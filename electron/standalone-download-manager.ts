import * as https from 'https';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { DownloadProgress, RuntimeMode, VersionOption } from './types';
import {
  STANDALONE_CACHE_ROOT,
  GITHUB_REPO,
  DOWNLOAD_MAX_RETRIES,
  DOWNLOAD_PROGRESS_THROTTLE_MS,
} from './constants';
import {
  VersionInUseError,
  installExtract,
  isVersionComplete,
  listCompleteVersions,
  livePidsInUse,
  pruneCache,
  versionDir,
} from './standalone-cache';

// Use dynamic import for tar (ESM package)
let tarExtract: (opts: { file: string; cwd: string }) => Promise<void>;
async function ensureTar() {
  if (!tarExtract) {
    const tar = await import('tar');
    tarExtract = tar.x.bind(tar);
  }
}

/**
 * Recursively copy a directory using individual fs.readFileSync/writeFileSync calls.
 * Unlike fs.cpSync, this works when the source is inside an asar archive because
 * Electron patches readFileSync/readdirSync/statSync to read from asar transparently.
 */
function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src)) {
    const srcPath = path.join(src, entry);
    const destPath = path.join(dest, entry);
    const stat = fs.statSync(srcPath);
    if (stat.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.writeFileSync(destPath, fs.readFileSync(srcPath));
    }
  }
}

/**
 * Manages downloading, caching, and extracting the Quilltap standalone
 * server tarball from GitHub Releases, and injecting the shell's native
 * modules into the extracted tree.
 *
 * Each version is kept in its own folder, `<root>/<version>/`, under a cache
 * root that belongs to the shell alone, following the standalone cache
 * contract (see ./standalone-cache.ts).
 */
export class StandaloneDownloadManager {
  private readonly cacheRoot: string;

  /** @param cacheRoot - the cache root; tests pass a scratch folder */
  constructor(cacheRoot: string = STANDALONE_CACHE_ROOT) {
    this.cacheRoot = cacheRoot;
  }

  /** The cache root, which holds one folder per version */
  getCacheRoot(): string {
    return this.cacheRoot;
  }

  /** The folder a version is (or would be) kept in */
  getVersionDir(version: string): string {
    return versionDir(this.cacheRoot, version);
  }

  /** Is a complete copy of this version in the cache? */
  isCacheValid(version: string): boolean {
    return isVersionComplete(this.getVersionDir(version));
  }

  /**
   * The cached version to fall back on when the wanted one cannot be
   * determined: the most recently started complete version, or null.
   */
  getCachedVersion(): string | null {
    return listCompleteVersions(this.cacheRoot)[0] ?? null;
  }

  /**
   * Prune the cache after `version` has started successfully: keep it and the
   * two most recently started others, never one a server runs from.
   */
  pruneAfterStart(version: string): string[] {
    const removed = pruneCache(this.cacheRoot, version);
    if (removed.length > 0) {
      console.log(`[StandaloneDownloadManager] Pruned cached server versions: ${removed.join(', ')}`);
    }
    return removed;
  }

  /** Build download URL for a specific version */
  static getDownloadUrl(version: string): string {
    return `https://github.com/${GITHUB_REPO}/releases/download/${version}/quilltap-standalone-${version}.tar.gz`;
  }

  /**
   * Query GitHub API for the latest release version.
   * @param channel - 'release' for stable, 'dev' for pre-releases
   */
  async getLatestVersion(channel: 'release' | 'dev' = 'release'): Promise<string> {
    if (channel === 'release') {
      // The /releases/latest endpoint returns the most recent non-prerelease
      const data = await this.githubApiGet(`/repos/${GITHUB_REPO}/releases/latest`);
      return data.tag_name;
    }

    // For dev, list recent releases and find the first prerelease
    const releases = await this.githubApiGet(`/repos/${GITHUB_REPO}/releases?per_page=20`);
    const prerelease = releases.find((r: { prerelease: boolean }) => r.prerelease);
    if (prerelease) {
      return prerelease.tag_name;
    }

    // Fallback to latest if no prerelease found
    const latest = await this.githubApiGet(`/repos/${GITHUB_REPO}/releases/latest`);
    return latest.tag_name;
  }

  /**
   * Fetch available server versions from GitHub Releases, filtered to >= minVersion.
   * Returns VersionOption[] sorted newest-first. Includes both stable and prerelease.
   */
  async getAvailableVersions(minVersion: string = '3.2.0', mode?: RuntimeMode): Promise<VersionOption[]> {
    const releases = await this.githubApiGet(`/repos/${GITHUB_REPO}/releases?per_page=100`);

    const minParts = minVersion.split('.').map(Number);

    return (releases as Array<{ tag_name: string; prerelease: boolean; assets: Array<{ name: string }> }>)
      .filter((r) => {
        // Filter by available assets for the requested runtime mode
        if (mode === 'docker') {
          // All tagged releases are assumed to have Docker images
        } else {
          // Default (embedded): must have a standalone tarball asset
          const hasStandalone = r.assets.some((a) => a.name.startsWith('quilltap-standalone-'));
          if (!hasStandalone) return false;
        }

        // Filter by minimum version (compare only major.minor.patch, ignore prerelease suffix)
        const baseTag = r.tag_name.replace(/^v/, '').split('-')[0];
        const parts = baseTag.split('.').map(Number);
        for (let i = 0; i < 3; i++) {
          const a = parts[i] || 0;
          const b = minParts[i] || 0;
          if (a > b) return true;
          if (a < b) return false;
        }
        return true; // equal
      })
      .map((r): VersionOption => ({
        tag: r.tag_name,
        label: r.prerelease ? `${r.tag_name} (pre-release)` : r.tag_name,
        prerelease: r.prerelease,
      }));
  }

  /**
   * Make sure `<root>/<version>/` holds a complete copy of the standalone
   * server, downloading and extracting it if not. Returns the version folder.
   *
   * The tarball goes to `<root>/.download-<version>-<pid>.tar.gz` and is
   * extracted to `<root>/.extract-<version>-<pid>/`; `.version` is written last
   * and the folder is renamed into place, so no other process ever sees a
   * half-written version and no other version is touched.
   *
   * With `force`, the version is downloaded again and the fresh copy swapped
   * in; that is refused with a VersionInUseError while a server runs from it.
   */
  async ensureStandalone(
    version: string,
    onProgress?: (progress: DownloadProgress) => void,
    options?: { force?: boolean },
  ): Promise<string> {
    const target = this.getVersionDir(version);
    const force = Boolean(options?.force);

    if (force) {
      const pids = livePidsInUse(target);
      if (pids.length > 0) throw new VersionInUseError(version, pids);
    } else if (isVersionComplete(target)) {
      return target;
    }

    await ensureTar();

    const url = StandaloneDownloadManager.getDownloadUrl(version);
    const tarballPath = path.join(this.cacheRoot, `.download-${version}-${process.pid}.tar.gz`);
    const extractDir = path.join(this.cacheRoot, `.extract-${version}-${process.pid}`);

    fs.mkdirSync(this.cacheRoot, { recursive: true });

    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= DOWNLOAD_MAX_RETRIES; attempt++) {
      try {
        await this.downloadFile(url, tarballPath, onProgress);

        fs.rmSync(extractDir, { recursive: true, force: true });
        fs.mkdirSync(extractDir);
        await tarExtract({ file: tarballPath, cwd: extractDir });

        // The version sidecar last: until it is written the folder is incomplete.
        fs.writeFileSync(path.join(extractDir, '.version'), version, 'utf-8');

        try { fs.unlinkSync(tarballPath); } catch { /* ignore */ }

        installExtract(extractDir, target, version, force);
        return target;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));

        // Clean up this attempt's download and extract
        try { fs.unlinkSync(tarballPath); } catch { /* ignore */ }
        fs.rmSync(extractDir, { recursive: true, force: true });

        // A server started from this version meanwhile: retrying cannot help.
        if (lastError instanceof VersionInUseError) throw lastError;

        console.error(`[StandaloneDownloadManager] Attempt ${attempt}/${DOWNLOAD_MAX_RETRIES} failed: ${lastError.message}`);

        if (attempt < DOWNLOAD_MAX_RETRIES) {
          const delayMs = Math.pow(2, attempt) * 1000;
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
      }
    }

    throw new Error(
      `Failed to download Quilltap server after ${DOWNLOAD_MAX_RETRIES} attempts.\n` +
      `URL: ${url}\n` +
      `Error: ${lastError ? lastError.message : 'Unknown error'}\n\n` +
      `Please check your internet connection and try again.\n` +
      `You can download manually from: https://github.com/${GITHUB_REPO}/releases`,
    );
  }

  /**
   * Copy native modules from the Electron app into the standalone directory.
   *
   * The standalone tarball ships without native modules (they're platform-
   * specific). The Electron app bundles the platform's prebuilt N-API
   * binaries, selected at build time by scripts/select-native-modules.ts, in
   * app.asar.unpacked/.
   *
   * We copy (not symlink) because symlinked modules resolve their transitive
   * dependencies relative to the symlink target, where they aren't available.
   * The copies go into this version's own folder, which belongs to the shell
   * alone, so they never reach the CLI's cache.
   */
  linkNativeModules(version: string): void {
    const standaloneNodeModules = path.join(this.getVersionDir(version), 'node_modules');

    if (!fs.existsSync(standaloneNodeModules)) {
      fs.mkdirSync(standaloneNodeModules, { recursive: true });
    }

    const copyModule = (name: string, sourceDir: string | null, forceOverwrite = false): void => {
      if (!sourceDir) return;
      const targetPath = path.join(standaloneNodeModules, name);

      // Check if something already exists (including broken symlinks)
      let targetExists = false;
      try {
        fs.lstatSync(targetPath);
        targetExists = true;
      } catch {
        // Nothing at this path
      }

      if (targetExists) {
        if (!forceOverwrite) {
          // For pure-JS modules, skip if version matches
          try {
            const srcPkg = JSON.parse(fs.readFileSync(path.join(sourceDir, 'package.json'), 'utf-8'));
            const dstPkg = JSON.parse(fs.readFileSync(path.join(targetPath, 'package.json'), 'utf-8'));
            if (srcPkg.version === dstPkg.version) return;
          } catch {
            // Can't compare — re-copy
          }
        }
        fs.rmSync(targetPath, { recursive: true, force: true });
      }

      // Ensure parent directory exists (for scoped packages like @img/sharp-*)
      const parentDir = path.dirname(targetPath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }

      try {
        copyDirRecursive(sourceDir, targetPath);
        console.log(`[StandaloneDownloadManager] Copied ${name}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[StandaloneDownloadManager] Could not copy ${name}: ${msg}`);
      }
    };

    // Copy better-sqlite3-multiple-ciphers as 'better-sqlite3' (the server
    // imports it via npm alias)
    const betterSqlite3Dir = this.resolveModuleDir('better-sqlite3-multiple-ciphers')
                          || this.resolveModuleDir('better-sqlite3');
    console.log(`[StandaloneDownloadManager] better-sqlite3 resolved to: ${betterSqlite3Dir ?? 'null'}`);
    copyModule('better-sqlite3', betterSqlite3Dir, true);

    // Copy sharp (contains native bindings)
    const sharpDir = this.resolveModuleDir('sharp');
    console.log(`[StandaloneDownloadManager] sharp resolved to: ${sharpDir ?? 'null'}`);
    copyModule('sharp', sharpDir, true);

    // Copy the packages in `scopeDir` whose names start with `prefix` (the
    // platform-specific binary packages of a prebuilt N-API module).
    const copyScopePackages = (scopeDir: string, scope: string, prefix = ''): void => {
      if (!fs.existsSync(scopeDir)) return;
      try {
        for (const pkg of fs.readdirSync(scopeDir)) {
          if (pkg.startsWith(prefix)) {
            copyModule(`${scope}/${pkg}`, path.join(scopeDir, pkg), true);
          }
        }
      } catch {
        // Non-fatal
      }
    };

    // Copy all @img packages (platform-specific sharp binaries + shared deps like @img/colour)
    if (sharpDir) copyScopePackages(path.join(path.dirname(sharpDir), '@img'), '@img');

    // Copy @napi-rs/canvas (pdfjs-dist's DOMMatrix/canvas backend) and its
    // platform-specific Skia binary package. The tarball strips the latter.
    const canvasDir = this.resolveModuleDir('@napi-rs/canvas');
    console.log(`[StandaloneDownloadManager] @napi-rs/canvas resolved to: ${canvasDir ?? 'null'}`);
    copyModule('@napi-rs/canvas', canvasDir, true);
    if (canvasDir) copyScopePackages(path.dirname(canvasDir), '@napi-rs', 'canvas-');

    // On macOS, replace the server's node-pty with the shell's. The signed app
    // runs with library validation on, so dyld refuses the npm package's ad-hoc
    // signed pty.node; the copy shipped in the app bundle carries the app's own
    // signature. The whole package is replaced so that no build/Release left by
    // the server's build is found first. The copy drops the exec bit from
    // spawn-helper; reconcileNodePtyHelper(), which runs next, restores it.
    // Elsewhere the server's copy loads as it is, and is left alone.
    if (process.platform === 'darwin') {
      const nodePtyDir = this.resolveModuleDir('node-pty');
      console.log(`[StandaloneDownloadManager] node-pty resolved to: ${nodePtyDir ?? 'null'}`);
      copyModule('node-pty', nodePtyDir, true);
      this.warnIfPrebuildMissing(standaloneNodeModules, 'node-pty', path.join(`${process.platform}-${process.arch}`, 'pty.node'));
    }

    // Version checks can't tell whether injection actually landed (a silent
    // resolution failure is how 4.1.14 shipped a binary-less sharp), so
    // confirm each prebuilt binary is physically present in the cache.
    this.warnIfNativeBinaryMissing(standaloneNodeModules, '@img', 'sharp-');
    this.warnIfNativeBinaryMissing(standaloneNodeModules, '@napi-rs', 'canvas-');
    this.warnIfPrebuildMissing(standaloneNodeModules, 'better-sqlite3', `${process.platform}-${process.arch}.node`);
  }

  /**
   * Log a warning when no package in `scope` starting with `prefix` carries a
   * `.node` binary in the standalone cache.
   */
  private warnIfNativeBinaryMissing(nodeModulesDir: string, scope: string, prefix: string): void {
    const scopeDir = path.join(nodeModulesDir, scope);
    try {
      for (const pkg of fs.readdirSync(scopeDir)) {
        if (!pkg.startsWith(prefix)) continue;
        const pkgDir = path.join(scopeDir, pkg);
        const hasBinary = (dir: string): boolean =>
          fs.readdirSync(dir, { withFileTypes: true }).some((entry) =>
            entry.isDirectory() ? hasBinary(path.join(dir, entry.name)) : entry.name.endsWith('.node'));
        if (hasBinary(pkgDir)) return;
      }
    } catch {
      // Scope directory absent — fall through to the warning
    }
    console.warn(`[StandaloneDownloadManager] No native ${scope}/${prefix}* binary present after injection`);
  }

  /**
   * Log a warning when `binary` (relative to the module's prebuilds folder) is
   * absent from the standalone cache.
   */
  private warnIfPrebuildMissing(nodeModulesDir: string, moduleName: string, binary: string): void {
    const expected = path.join(nodeModulesDir, moduleName, 'prebuilds', binary);
    if (!fs.existsSync(expected)) {
      console.warn(`[StandaloneDownloadManager] No native ${moduleName} binary present after injection (expected ${expected})`);
    }
  }

  /**
   * Reconcile node-pty's spawn-helper executable in the extracted standalone tree.
   *
   * node-pty ships two build artifacts: the `pty.node` addon and a separate
   * `spawn-helper` executable. Its loader prefers `build/Release/` over
   * `prebuilds/`, so when the tarball ships `build/Release/pty.node` it then
   * looks for `build/Release/spawn-helper` next to it — which the server build
   * does not always emit there — and a missing or non-executable helper yields
   * `posix_spawnp failed` when a PTY is spawned. Two failure modes are handled:
   *
   *   (a) tar extraction, or the copy made by linkNativeModules() on macOS, drops
   *       the exec bit on the `prebuilds/*` helpers;
   *   (b) `build/Release/spawn-helper` is absent beside `build/Release/pty.node`.
   *
   * The helper is a plain executable with no Node linkage, so it is ABI-
   * independent: the matching-platform prebuilt copy runs fine regardless of
   * which Node ABI `pty.node` was built against. Windows uses ConPTY and has no
   * helper, so this is a no-op there. Idempotent and non-fatal by design, it
   * runs on every embedded boot so a previously-extracted cache self-heals too.
   */
  reconcileNodePtyHelper(version: string): void {
    // Windows uses ConPTY — there is no spawn-helper to reconcile.
    if (process.platform === 'win32') return;

    const ptyDir = path.join(this.getVersionDir(version), 'node_modules', 'node-pty');
    const prebuildsDir = path.join(ptyDir, 'prebuilds');

    // Server versions without node-pty (or a not-yet-extracted cache): nothing to do.
    if (!fs.existsSync(prebuildsDir)) return;

    // (a) Restore the exec bit on every shipped prebuild helper (tar drops it).
    let prebuildDirs: string[] = [];
    try {
      prebuildDirs = fs.readdirSync(prebuildsDir);
    } catch {
      return;
    }
    for (const dir of prebuildDirs) {
      const helper = path.join(prebuildsDir, dir, 'spawn-helper');
      try {
        if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[StandaloneDownloadManager] Could not chmod prebuilds/${dir}/spawn-helper: ${msg}`);
      }
    }

    // (b) Backfill build/Release/spawn-helper beside a shipped build/Release/pty.node.
    const builtAddon = path.join(ptyDir, 'build', 'Release', 'pty.node');
    const builtHelper = path.join(ptyDir, 'build', 'Release', 'spawn-helper');
    if (fs.existsSync(builtAddon) && !fs.existsSync(builtHelper)) {
      const key = `${process.platform}-${process.arch}`; // e.g. darwin-arm64
      const prebuiltHelper = path.join(prebuildsDir, key, 'spawn-helper');
      if (fs.existsSync(prebuiltHelper)) {
        try {
          fs.copyFileSync(prebuiltHelper, builtHelper);
          fs.chmodSync(builtHelper, 0o755);
          console.log('[StandaloneDownloadManager] Backfilled node-pty build/Release/spawn-helper');
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`[StandaloneDownloadManager] Could not backfill node-pty spawn-helper: ${msg}`);
        }
      } else {
        console.warn(`[StandaloneDownloadManager] node-pty prebuilt helper missing for ${key}; cannot backfill build/Release/spawn-helper`);
      }
    }
  }

  // --- Private helpers ---

  /**
   * Resolve a module's directory from the Electron app's node_modules.
   *
   * In packaged builds, require.resolve returns paths through app.asar
   * (virtual filesystem). Electron's patched fs module can read from asar
   * transparently, so we use the asar path directly for copying.
   *
   * For modules with native .node binaries, electron-builder extracts them
   * to app.asar.unpacked/. We prefer the unpacked path when it exists
   * (it has the real native binaries), falling back to the asar path
   * (which works for pure-JS modules via Electron's fs patching).
   *
   * Resolution cannot go through `require.resolve(name + '/package.json')`
   * alone: packages with a restrictive `exports` map that omits
   * `./package.json` (sharp does so from 0.35.0 onward) make that throw
   * ERR_PACKAGE_PATH_NOT_EXPORTED, which silently skipped the injection and
   * left the server with the tarball's binary-less sharp. We therefore locate
   * the package directory on disk via the module resolution paths, and only
   * fall back to require.resolve for layouts those paths don't cover.
   */
  private resolveModuleDir(moduleName: string): string | null {
    const dir = this.findPackageDir(moduleName);
    if (!dir) return null;

    // In packaged builds, check if an unpacked version exists (native modules)
    if (dir.includes('app.asar' + path.sep)) {
      const unpackedDir = dir.replace(/app\.asar([\/\\])/, 'app.asar.unpacked$1');
      try {
        fs.accessSync(path.join(unpackedDir, 'package.json'));
        return unpackedDir;
      } catch {
        // No unpacked version — use asar path (Electron fs can read it for copying)
        return dir;
      }
    }

    return dir;
  }

  /**
   * Locate a package's directory without consulting its `exports` map.
   *
   * Walks the same candidate node_modules directories Node would search and
   * returns the first one containing the package's package.json. Falls back to
   * resolving the package entry point and climbing to its package root for
   * layouts require.resolve.paths() doesn't enumerate.
   */
  private findPackageDir(moduleName: string): string | null {
    const candidates = require.resolve.paths(moduleName) ?? [];
    for (const base of candidates) {
      const dir = path.join(base, ...moduleName.split('/'));
      try {
        fs.accessSync(path.join(dir, 'package.json'));
        return dir;
      } catch {
        // Not here — keep looking
      }
    }

    try {
      let dir = path.dirname(require.resolve(moduleName));
      // Climb until the package.json we find is the package's own
      while (true) {
        const candidate = path.join(dir, 'package.json');
        if (fs.existsSync(candidate)) {
          const name = JSON.parse(fs.readFileSync(candidate, 'utf-8')).name;
          if (name === moduleName) return dir;
        }
        const parent = path.dirname(dir);
        if (parent === dir) return null;
        dir = parent;
      }
    } catch {
      return null;
    }
  }

  /** Make a GET request to the GitHub API and parse JSON response */
  private githubApiGet(apiPath: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const options = {
        hostname: 'api.github.com',
        path: apiPath,
        headers: {
          'User-Agent': 'quilltap-shell',
          'Accept': 'application/vnd.github.v3+json',
        },
      };

      https.get(options, (response) => {
        if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          this.githubApiGet(response.headers.location).then(resolve).catch(reject);
          return;
        }

        if (response.statusCode !== 200) {
          reject(new Error(`GitHub API returned HTTP ${response.statusCode}`));
          return;
        }

        let body = '';
        response.on('data', (chunk: string) => { body += chunk; });
        response.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(new Error('Failed to parse GitHub API response'));
          }
        });
        response.on('error', reject);
      }).on('error', reject);
    });
  }

  /** Download a file from a URL, following redirects, with progress reporting */
  protected downloadFile(
    url: string,
    destPath: string,
    onProgress?: (progress: DownloadProgress) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const protocol = url.startsWith('https') ? https : http;

      const request = protocol.get(url, { headers: { 'User-Agent': 'quilltap-shell' } }, (response) => {
        // Handle redirects (GitHub releases redirect to S3)
        if (
          response.statusCode &&
          response.statusCode >= 300 &&
          response.statusCode < 400 &&
          response.headers.location
        ) {
          this.downloadFile(response.headers.location, destPath, onProgress).then(resolve).catch(reject);
          return;
        }

        if (response.statusCode !== 200) {
          reject(new Error(`HTTP ${response.statusCode}: ${response.statusMessage}`));
          return;
        }

        const totalBytes = parseInt(response.headers['content-length'] || '0', 10);
        let bytesReceived = 0;
        let lastProgressTime = 0;
        let lastProgressBytes = 0;

        const tempPath = destPath + '.tmp';
        const fileStream = fs.createWriteStream(tempPath);

        response.on('data', (chunk: Buffer) => {
          bytesReceived += chunk.length;

          const now = Date.now();
          if (onProgress && now - lastProgressTime >= DOWNLOAD_PROGRESS_THROTTLE_MS) {
            const elapsed = (now - lastProgressTime) / 1000;
            const bytesInPeriod = bytesReceived - lastProgressBytes;
            const speedBps = elapsed > 0 ? bytesInPeriod / elapsed : 0;
            const percent = totalBytes > 0 ? Math.round((bytesReceived / totalBytes) * 100) : 0;

            onProgress({
              phase: 'downloading',
              bytesReceived,
              totalBytes,
              percent,
              speed: this.formatSpeed(speedBps),
            });

            lastProgressTime = now;
            lastProgressBytes = bytesReceived;
          }
        });

        response.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close(() => {
            // Send final 100% progress
            if (onProgress && totalBytes > 0) {
              onProgress({
                phase: 'downloading',
                bytesReceived,
                totalBytes,
                percent: 100,
                speed: '',
              });
            }
            // Move temp file to final location
            fs.renameSync(tempPath, destPath);
            resolve();
          });
        });

        fileStream.on('error', (err) => {
          try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
          reject(err);
        });

        response.on('error', reject);
      });

      request.on('error', reject);
    });
  }

  private formatSpeed(bytesPerSecond: number): string {
    if (bytesPerSecond >= 1024 * 1024) {
      return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
    }
    if (bytesPerSecond >= 1024) {
      return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
    }
    return `${Math.round(bytesPerSecond)} B/s`;
  }
}
