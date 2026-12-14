#!/usr/bin/env npx tsx
/**
 * Clean Server Cache
 *
 * Removes the shell's downloaded standalone server cache (every cached
 * version) so the next launch downloads and extracts a fresh copy. Also
 * removes the old cache the shell once shared with the npm CLI, if it is
 * still there. The CLI's own cache (`cli-standalone`) is left alone.
 *
 * Versions a server is running from right now are kept.
 *
 * Usage:
 *   npx tsx scripts/clean-server-cache.ts
 *   npm run clean:server-cache
 */

import * as fs from 'fs';
import * as path from 'path';
import { LEGACY_STANDALONE_CACHE_DIR, STANDALONE_CACHE_ROOT } from '../electron/constants';
import { livePidsInUse, removeLegacyStandaloneCache } from '../electron/standalone-cache';

function cleanShellCache(root: string): void {
  if (!fs.existsSync(root)) {
    console.log(`Nothing to clean (${root} does not exist)`);
    return;
  }

  let kept = 0;
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    const pids = livePidsInUse(full);
    if (pids.length > 0) {
      console.log(`Kept ${name}: a server is running from it (PID ${pids.join(', ')})`);
      kept++;
      continue;
    }
    fs.rmSync(full, { recursive: true, force: true });
  }
  if (kept === 0) fs.rmSync(root, { recursive: true, force: true });
  console.log(`Cleared ${root}`);
}

async function main(): Promise<void> {
  cleanShellCache(STANDALONE_CACHE_ROOT);
  if (await removeLegacyStandaloneCache(LEGACY_STANDALONE_CACHE_DIR)) {
    console.log(`Removed the old shared cache at ${LEGACY_STANDALONE_CACHE_DIR}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
