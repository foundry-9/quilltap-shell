/**
 * The shell's standalone server cache: one folder per server version under a
 * root that belongs to the shell alone, installed atomically, marked while a
 * server runs from it, and pruned after a successful start.
 *
 * These are the rules of the standalone cache contract shared with the npm CLI
 * (quilltap-server docs/developer/features/standalone-cache-shell-contract.md);
 * the CLI's implementation is packages/quilltap/lib/download-manager.js.
 * Everything here takes the cache root or a version folder as an argument, so
 * it touches nothing outside the folders it is given.
 */

import * as fs from 'fs';
import * as path from 'path';

/** The version just started plus the two most recently started others (rule 5). */
export const KEEP_VERSIONS = 3;

const IN_USE_DIR = '.in-use';
const LAST_STARTED_FILE = '.last-started';

/**
 * `.download-<version>-<pid>.tar.gz[.tmp]`, `.extract-<version>-<pid>`,
 * `.stale-<version>-<pid>`: in-progress or abandoned work of process <pid>.
 */
const TEMP_ENTRY_PATTERN = /^\.(?:download|extract|stale)-.+-(\d+)(?:\.tar\.gz(?:\.tmp)?)?$/;

/**
 * What renaming a folder onto an existing non-empty one fails with (POSIX
 * gives ENOTEMPTY or EEXIST; Windows gives EPERM or EACCES).
 */
const TARGET_EXISTS_CODES = new Set(['ENOTEMPTY', 'EEXIST', 'EPERM', 'EACCES']);
const MAX_INSTALL_ATTEMPTS = 5;

/** A forced re-download, refused because a server runs from the version (rule 7). */
export class VersionInUseError extends Error {
  readonly version: string;
  readonly pids: number[];

  constructor(version: string, pids: number[]) {
    super(`Quilltap ${version} is running from the server cache (PID ${pids.join(', ')}); stop it before downloading it again.`);
    this.name = 'VersionInUseError';
    this.version = version;
    this.pids = pids;
  }
}

/** Is process `pid` alive? A process we may not signal still counts as alive. */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The folder one version is kept in (rule 2). */
export function versionDir(root: string, version: string): string {
  return path.join(root, version);
}

/**
 * Is this version folder complete: it holds `server.js` and a `.version` file
 * whose content is the folder's own name. Nothing else counts as cached (rule 2).
 */
export function isVersionComplete(dir: string): boolean {
  if (!fs.existsSync(path.join(dir, 'server.js'))) {
    return false;
  }
  try {
    return fs.readFileSync(path.join(dir, '.version'), 'utf-8').trim() === path.basename(dir);
  } catch {
    return false;
  }
}

/**
 * Record that process `pid` runs a server from this version folder, and touch
 * `.last-started`, which pruning orders versions by (rule 4).
 */
export function markInUse(dir: string, pid: number): void {
  const markers = path.join(dir, IN_USE_DIR);
  fs.mkdirSync(markers, { recursive: true });
  fs.writeFileSync(path.join(markers, String(pid)), '');
  const lastStarted = path.join(dir, LAST_STARTED_FILE);
  const now = new Date();
  try {
    fs.utimesSync(lastStarted, now, now);
  } catch {
    fs.writeFileSync(lastStarted, '');
  }
}

/** Remove process `pid`'s marker from this version folder. Never throws. */
export function clearInUse(dir: string, pid: number): void {
  try {
    fs.unlinkSync(path.join(dir, IN_USE_DIR, String(pid)));
  } catch {
    // Already gone, or the folder was never marked.
  }
}

/**
 * The PIDs named by this version's markers that are still alive. A version is
 * in use while this list is not empty (rule 4).
 */
export function livePidsInUse(dir: string): number[] {
  let names: string[];
  try {
    names = fs.readdirSync(path.join(dir, IN_USE_DIR));
  } catch {
    return [];
  }
  return names
    .filter((name) => /^\d+$/.test(name))
    .map((name) => parseInt(name, 10))
    .filter((pid) => isPidAlive(pid));
}

/** The `.last-started` time of a version folder, 0 when it was never started. */
function lastStartedMs(dir: string): number {
  try {
    return fs.statSync(path.join(dir, LAST_STARTED_FILE)).mtimeMs;
  } catch {
    return 0;
  }
}

/** The names of the complete versions in the cache, most recently started first. */
export function listCompleteVersions(root: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .filter((entry) => isVersionComplete(path.join(root, entry.name)))
    .map((entry) => ({ name: entry.name, startedMs: lastStartedMs(path.join(root, entry.name)) }))
    .sort((a, b) => b.startedMs - a.startedMs)
    .map((entry) => entry.name);
}

/**
 * Remove a folder or file in the cache root. A version folder is first renamed
 * to a `.stale-*` name so that no other process ever sees it half deleted.
 */
function removeEntry(root: string, name: string): void {
  let target = path.join(root, name);
  if (!name.startsWith('.')) {
    const stale = path.join(root, `.stale-${name}-${process.pid}`);
    fs.renameSync(target, stale);
    target = stale;
  }
  fs.rmSync(target, { recursive: true, force: true });
}

/**
 * Prune the cache after a successful start of `keepVersion` (rule 5): keep it
 * and the two most recently started other versions, delete the rest that are
 * not in use, and delete any `.download-*`, `.extract-*` or `.stale-*` entry
 * whose process is no longer alive.
 *
 * @returns the names of the versions removed
 */
export function pruneCache(root: string, keepVersion: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    const match = TEMP_ENTRY_PATTERN.exec(entry.name);
    if (!match) continue;
    if (isPidAlive(parseInt(match[1], 10))) continue;
    fs.rmSync(path.join(root, entry.name), { recursive: true, force: true });
  }

  const others = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== keepVersion)
    .map((entry) => ({ name: entry.name, startedMs: lastStartedMs(path.join(root, entry.name)) }))
    .sort((a, b) => b.startedMs - a.startedMs);

  const removed: string[] = [];
  for (const candidate of others.slice(KEEP_VERSIONS - 1)) {
    if (livePidsInUse(path.join(root, candidate.name)).length > 0) continue;
    try {
      removeEntry(root, candidate.name);
      removed.push(candidate.name);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[StandaloneCache] Could not remove cached server ${candidate.name}: ${msg}`);
    }
  }
  return removed;
}

/**
 * Rename a finished extract into `<root>/<version>/` (rule 3).
 *
 * If a complete folder is already there (another process won), the extract is
 * deleted and that folder is used, unless `replace` is set (a forced
 * re-download, rule 7, refused while the version is in use). An incomplete
 * folder, or a complete one being replaced, is renamed aside to
 * `.stale-<version>-<pid>`, the extract is renamed in, and the aside copy is
 * deleted.
 */
export function installExtract(extractDir: string, target: string, version: string, replace: boolean): void {
  const root = path.dirname(target);
  const stale = path.join(root, `.stale-${version}-${process.pid}`);

  for (let attempt = 0; attempt < MAX_INSTALL_ATTEMPTS; attempt++) {
    try {
      fs.renameSync(extractDir, target);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (!TARGET_EXISTS_CODES.has(code) || !fs.existsSync(target)) throw err;
    }

    if (isVersionComplete(target) && !replace) {
      fs.rmSync(extractDir, { recursive: true, force: true });
      return;
    }
    if (replace) {
      const pids = livePidsInUse(target);
      if (pids.length > 0) throw new VersionInUseError(version, pids);
    }
    try {
      fs.renameSync(target, stale);
    } catch (err) {
      // Another process moved it first; try again with whatever is there now.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      continue;
    }
    fs.rmSync(stale, { recursive: true, force: true });
  }
  throw new Error(`Could not put Quilltap ${version} in place at ${target}: another process kept replacing it.`);
}

/**
 * Delete the single-tree cache the shell once shared with the CLI (shell work
 * item 2). It is renamed aside to `.<name>-removing-<pid>` first, so nothing
 * ever sees it half deleted, then removed without blocking. An aside copy left
 * by an earlier run that was interrupted is removed too. A missing folder is
 * not an error, and nothing else in its parent is touched (the CLI's
 * `cli-standalone` included).
 *
 * @returns true when there was anything to remove
 */
export async function removeLegacyStandaloneCache(legacyDir: string): Promise<boolean> {
  const parent = path.dirname(legacyDir);
  const asidePrefix = `.${path.basename(legacyDir)}-removing-`;
  const doomed: string[] = [];

  let names: string[] = [];
  try {
    names = fs.readdirSync(parent);
  } catch {
    return false;
  }
  for (const name of names) {
    if (!name.startsWith(asidePrefix)) continue;
    const pid = parseInt(name.slice(asidePrefix.length), 10);
    if (!isPidAlive(pid)) doomed.push(path.join(parent, name));
  }

  if (names.includes(path.basename(legacyDir))) {
    const aside = path.join(parent, `${asidePrefix}${process.pid}`);
    try {
      fs.renameSync(legacyDir, aside);
      doomed.push(aside);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  for (const dir of doomed) {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
  return doomed.length > 0;
}
