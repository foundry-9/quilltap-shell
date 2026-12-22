/**
 * The shell's side of the standalone cache contract
 * (quilltap-server docs/developer/features/standalone-cache-shell-contract.md).
 */

import { after, beforeEach, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  clearInUse,
  installExtract,
  isVersionComplete,
  listCompleteVersions,
  livePidsInUse,
  markInUse,
  pruneCache,
  removeLegacyStandaloneCache,
  VersionInUseError,
} from '../electron/standalone-cache';
import { StandaloneDownloadManager } from '../electron/standalone-download-manager';
import { DownloadProgress } from '../electron/types';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'quilltap-shell-cache-test-'));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

let root: string;
let counter = 0;
beforeEach(() => {
  root = path.join(scratch, `root-${counter++}`);
  fs.mkdirSync(root, { recursive: true });
});

/** A PID that belonged to a process which has since exited. */
function deadPid(): number {
  const result = spawnSync(process.execPath, ['-e', '']);
  assert.ok(result.pid);
  return result.pid;
}

/** Write a complete version folder by hand. */
function writeVersion(version: string, startedSecondsAgo?: number): string {
  const dir = path.join(root, version);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'server.js'), `// ${version}\n`);
  fs.writeFileSync(path.join(dir, '.version'), version);
  if (startedSecondsAgo !== undefined) {
    const lastStarted = path.join(dir, '.last-started');
    fs.writeFileSync(lastStarted, '');
    const when = new Date(Date.now() - startedSecondsAgo * 1000);
    fs.utimesSync(lastStarted, when, when);
  }
  return dir;
}

/** Build a tarball shaped like a standalone release asset. */
async function makeTarball(version: string): Promise<string> {
  const src = fs.mkdtempSync(path.join(scratch, 'src-'));
  fs.writeFileSync(path.join(src, 'server.js'), `// server ${version}\n`);
  fs.mkdirSync(path.join(src, 'node_modules', 'example'), { recursive: true });
  fs.writeFileSync(path.join(src, 'node_modules', 'example', 'index.js'), 'module.exports = 1;\n');
  const file = path.join(scratch, `quilltap-standalone-${version}-${counter++}.tar.gz`);
  const tar = await import('tar');
  await tar.c({ gzip: true, file, cwd: src }, ['server.js', 'node_modules']);
  return file;
}

/** A download manager whose "network" serves local tarballs and counts requests. */
class FakeDownloadManager extends StandaloneDownloadManager {
  readonly downloads: Array<{ url: string; destPath: string }> = [];
  private readonly tarballs = new Map<string, string>();

  serve(version: string, tarball: string): void {
    this.tarballs.set(StandaloneDownloadManager.getDownloadUrl(version), tarball);
  }

  protected override async downloadFile(
    url: string,
    destPath: string,
    _onProgress?: (progress: DownloadProgress) => void,
  ): Promise<void> {
    this.downloads.push({ url, destPath });
    const tarball = this.tarballs.get(url);
    if (!tarball) throw new Error(`no tarball for ${url}`);
    fs.copyFileSync(tarball, destPath);
  }
}

describe('isVersionComplete (rule 2)', () => {
  it('needs server.js and a .version naming the folder', () => {
    const dir = writeVersion('4.17.0');
    assert.equal(isVersionComplete(dir), true);

    fs.writeFileSync(path.join(dir, '.version'), '4.16.0');
    assert.equal(isVersionComplete(dir), false);

    fs.writeFileSync(path.join(dir, '.version'), '4.17.0');
    fs.unlinkSync(path.join(dir, 'server.js'));
    assert.equal(isVersionComplete(dir), false);
  });

  it('does not count a folder without .version', () => {
    const dir = path.join(root, '4.17.0');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'server.js'), '');
    assert.equal(isVersionComplete(dir), false);
  });
});

describe('ensureStandalone (rules 2, 3 and 7)', () => {
  it('keeps two versions side by side, and switching between them does not download again', async () => {
    const manager = new FakeDownloadManager(root);
    manager.serve('4.16.0', await makeTarball('4.16.0'));
    manager.serve('4.17.0', await makeTarball('4.17.0'));

    const a = await manager.ensureStandalone('4.16.0');
    const b = await manager.ensureStandalone('4.17.0');
    assert.equal(a, path.join(root, '4.16.0'));
    assert.equal(b, path.join(root, '4.17.0'));
    assert.equal(manager.downloads.length, 2);

    assert.equal(await manager.ensureStandalone('4.16.0'), a);
    assert.equal(await manager.ensureStandalone('4.17.0'), b);
    assert.equal(manager.downloads.length, 2);

    assert.equal(manager.isCacheValid('4.16.0'), true);
    assert.equal(manager.isCacheValid('4.17.0'), true);
    assert.equal(fs.readFileSync(path.join(a, '.version'), 'utf-8'), '4.16.0');
    assert.ok(fs.existsSync(path.join(b, 'node_modules', 'example', 'index.js')));
  });

  it('downloads into the root under its own PID and leaves no temporary entries', async () => {
    const manager = new FakeDownloadManager(root);
    manager.serve('4.17.0', await makeTarball('4.17.0'));
    await manager.ensureStandalone('4.17.0');

    assert.equal(manager.downloads[0].destPath, path.join(root, `.download-4.17.0-${process.pid}.tar.gz`));
    assert.deepEqual(fs.readdirSync(root), ['4.17.0']);
  });

  it('replaces an incomplete version folder', async () => {
    const broken = path.join(root, '4.17.0');
    fs.mkdirSync(broken);
    fs.writeFileSync(path.join(broken, 'leftover'), '');

    const manager = new FakeDownloadManager(root);
    manager.serve('4.17.0', await makeTarball('4.17.0'));
    await manager.ensureStandalone('4.17.0');

    assert.equal(isVersionComplete(broken), true);
    assert.equal(fs.existsSync(path.join(broken, 'leftover')), false);
    assert.deepEqual(fs.readdirSync(root), ['4.17.0']);
  });

  it('refuses a forced re-download while the version is in use', async () => {
    const dir = writeVersion('4.17.0');
    markInUse(dir, process.pid);

    const manager = new FakeDownloadManager(root);
    manager.serve('4.17.0', await makeTarball('4.17.0'));
    await assert.rejects(manager.ensureStandalone('4.17.0', undefined, { force: true }), VersionInUseError);
    assert.equal(manager.downloads.length, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'server.js'), 'utf-8'), '// 4.17.0\n');
  });

  it('swaps a fresh copy in on a forced re-download when nothing runs from it', async () => {
    const dir = writeVersion('4.17.0');
    markInUse(dir, deadPid());

    const manager = new FakeDownloadManager(root);
    manager.serve('4.17.0', await makeTarball('4.17.0'));
    await manager.ensureStandalone('4.17.0', undefined, { force: true });

    assert.equal(manager.downloads.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, 'server.js'), 'utf-8'), '// server 4.17.0\n');
    assert.deepEqual(fs.readdirSync(root), ['4.17.0']);
  });

  it('falls back to the most recently started complete version', () => {
    writeVersion('4.15.0', 300);
    writeVersion('4.16.0', 10);
    writeVersion('4.17.0', 100);
    fs.mkdirSync(path.join(root, '4.18.0'));
    const manager = new StandaloneDownloadManager(root);
    assert.equal(manager.getCachedVersion(), '4.16.0');
    assert.deepEqual(listCompleteVersions(root), ['4.16.0', '4.17.0', '4.15.0']);
  });

  it('reports no cached version for an empty or missing root', () => {
    assert.equal(new StandaloneDownloadManager(root).getCachedVersion(), null);
    assert.equal(new StandaloneDownloadManager(path.join(root, 'missing')).getCachedVersion(), null);
  });
});

describe('installExtract (rule 3)', () => {
  function makeExtract(version: string, body: string): string {
    const dir = path.join(root, `.extract-${version}-${process.pid}`);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'server.js'), body);
    fs.writeFileSync(path.join(dir, '.version'), version);
    return dir;
  }

  it('keeps a complete folder that is already there and deletes its own extract', () => {
    const target = writeVersion('4.17.0');
    const extract = makeExtract('4.17.0', 'new');
    installExtract(extract, target, '4.17.0', false);
    assert.equal(fs.readFileSync(path.join(target, 'server.js'), 'utf-8'), '// 4.17.0\n');
    assert.equal(fs.existsSync(extract), false);
    assert.deepEqual(fs.readdirSync(root), ['4.17.0']);
  });
});

describe('in-use markers (rule 4)', () => {
  it('marks, lists live PIDs only, and clears', () => {
    const dir = writeVersion('4.17.0');
    const dead = deadPid();
    markInUse(dir, process.pid);
    markInUse(dir, dead);

    assert.ok(fs.existsSync(path.join(dir, '.last-started')));
    assert.deepEqual(livePidsInUse(dir), [process.pid]);

    clearInUse(dir, process.pid);
    assert.deepEqual(livePidsInUse(dir), []);
    clearInUse(dir, process.pid); // a second clear is harmless
  });

  it('touches .last-started on each start', () => {
    const dir = writeVersion('4.17.0', 600);
    const before = fs.statSync(path.join(dir, '.last-started')).mtimeMs;
    markInUse(dir, process.pid);
    assert.ok(fs.statSync(path.join(dir, '.last-started')).mtimeMs > before);
  });
});

describe('pruneCache (rule 5)', () => {
  it('keeps the version started and the two most recently started others', () => {
    writeVersion('4.13.0', 500);
    writeVersion('4.14.0', 400);
    writeVersion('4.15.0', 300);
    writeVersion('4.16.0', 200);
    writeVersion('4.17.0', 100);
    writeVersion('4.12.0', 1);

    const removed = pruneCache(root, '4.13.0');
    assert.deepEqual(removed.sort(), ['4.14.0', '4.15.0', '4.16.0']);
    assert.deepEqual(fs.readdirSync(root).sort(), ['4.12.0', '4.13.0', '4.17.0']);
  });

  it('never removes a version in use', () => {
    writeVersion('4.14.0', 400);
    const running = writeVersion('4.15.0', 300);
    writeVersion('4.16.0', 200);
    writeVersion('4.17.0', 100);
    markInUse(running, process.pid);
    // markInUse made 4.15.0 the most recent; age it again so pruning would pick it.
    const old = new Date(Date.now() - 900_000);
    fs.utimesSync(path.join(running, '.last-started'), old, old);

    const removed = pruneCache(root, '4.17.0');
    assert.deepEqual(removed, []);
    assert.ok(fs.existsSync(running));
    assert.deepEqual(fs.readdirSync(root).sort(), ['4.14.0', '4.15.0', '4.16.0', '4.17.0']);
  });

  it('removes temporary entries of dead processes and keeps those of live ones', () => {
    writeVersion('4.17.0');
    const dead = deadPid();
    const live = process.pid;
    const deadEntries = [
      `.download-4.18.0-${dead}.tar.gz`,
      `.download-4.18.0-${dead}.tar.gz.tmp`,
      `.extract-4.18.0-${dead}`,
      `.stale-4.16.0-${dead}`,
    ];
    const liveEntries = [`.download-4.18.0-${live}.tar.gz`, `.extract-4.18.0-${live}`];
    for (const name of [...deadEntries, ...liveEntries]) {
      if (name.includes('.tar.gz')) fs.writeFileSync(path.join(root, name), '');
      else fs.mkdirSync(path.join(root, name));
    }

    pruneCache(root, '4.17.0');
    assert.deepEqual(fs.readdirSync(root).sort(), ['4.17.0', ...liveEntries].sort());
  });

  it('does nothing when the root is missing', () => {
    assert.deepEqual(pruneCache(path.join(root, 'missing'), '4.17.0'), []);
  });
});

describe('removeLegacyStandaloneCache (shell work item 2)', () => {
  it('removes the old shared folder and nothing beside it', async () => {
    const legacy = path.join(root, 'standalone');
    fs.mkdirSync(path.join(legacy, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(legacy, 'server.js'), '');
    fs.writeFileSync(path.join(legacy, '.version'), '4.10.0');
    fs.mkdirSync(path.join(root, 'cli-standalone', '4.17.0'), { recursive: true });
    fs.mkdirSync(path.join(root, 'shell-standalone', '4.17.0'), { recursive: true });

    assert.equal(await removeLegacyStandaloneCache(legacy), true);
    assert.deepEqual(fs.readdirSync(root).sort(), ['cli-standalone', 'shell-standalone']);
    assert.ok(fs.existsSync(path.join(root, 'cli-standalone', '4.17.0')));
  });

  it('is a no-op when the folder is missing, even when its parent is missing', async () => {
    assert.equal(await removeLegacyStandaloneCache(path.join(root, 'standalone')), false);
    assert.equal(await removeLegacyStandaloneCache(path.join(root, 'nowhere', 'standalone')), false);
  });

  it('finishes removing an aside copy an interrupted run left behind', async () => {
    const leftover = path.join(root, `.standalone-removing-${deadPid()}`);
    fs.mkdirSync(path.join(leftover, 'node_modules'), { recursive: true });
    assert.equal(await removeLegacyStandaloneCache(path.join(root, 'standalone')), true);
    assert.deepEqual(fs.readdirSync(root), []);
  });
});

describe('node-pty injection', () => {
  const version = '9.9.9';
  let ptyDir: string;

  beforeEach(() => {
    // A server's node-pty as the tarball ships it, with a foreign build/Release
    ptyDir = path.join(writeVersion(version), 'node_modules', 'node-pty');
    fs.mkdirSync(path.join(ptyDir, 'build', 'Release'), { recursive: true });
    fs.writeFileSync(path.join(ptyDir, 'build', 'Release', 'pty.node'), 'from the server');
    fs.writeFileSync(path.join(ptyDir, 'package.json'), '{"name":"node-pty","version":"1.1.0"}');
    const manager = new StandaloneDownloadManager(root);
    manager.linkNativeModules(version);
    manager.reconcileNodePtyHelper(version);
  });

  it('replaces the server copy with one that spawns a terminal on macOS', { skip: process.platform !== 'darwin' }, () => {
    assert.equal(fs.existsSync(path.join(ptyDir, 'build')), false);
    const script =
      "const t = require(process.argv[1]).spawn('/bin/sh', ['-c', 'echo pty-ok'], {});" +
      "let out = ''; t.onData((d) => { out += d; });" +
      'setTimeout(() => { console.log(out); process.exit(0); }, 1000);';
    const result = spawnSync(process.execPath, ['-e', script, ptyDir], { encoding: 'utf-8' });
    assert.match(result.stdout, /pty-ok/, result.stderr);
  });

  it('leaves the server copy alone elsewhere', { skip: process.platform === 'darwin' }, () => {
    assert.equal(fs.readFileSync(path.join(ptyDir, 'build', 'Release', 'pty.node'), 'utf-8'), 'from the server');
  });
});
