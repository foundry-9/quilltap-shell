import * as fs from 'fs';
import * as path from 'path';

/** Size limits for one rolling log: the live file plus numbered archives `.1` … `.(maxFiles - 1)` */
export interface RollingLogLimits {
  /** Rotate once the live log would grow past this many bytes */
  maxBytes: number;
  /** Total files kept, the live log included */
  maxFiles: number;
}

/** Tracked size of each live log file, so we don't stat on every line */
const logSizes = new Map<string, number>();

/** Shift `log.N` → `log.N+1` (dropping the oldest), then the live log → `log.1` */
function rotate(logPath: string, maxFiles: number): void {
  for (let i = maxFiles - 1; i >= 1; i--) {
    const src = i === 1 ? logPath : `${logPath}.${i - 1}`;
    const dest = `${logPath}.${i}`;
    if (fs.existsSync(src)) fs.renameSync(src, dest);
  }
}

/**
 * Append one line to a log file, rotating it by size. Best-effort: a failure
 * to write is swallowed, since logging must never take the app down with it.
 */
export function appendRollingLog(logPath: string, line: string, limits: RollingLogLimits): void {
  try {
    const entry = line + '\n';
    const entryBytes = Buffer.byteLength(entry);

    let size = logSizes.get(logPath);
    if (size === undefined) {
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      size = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
    }
    if (size > 0 && size + entryBytes > limits.maxBytes) {
      rotate(logPath, limits.maxFiles);
      size = 0;
    }

    fs.appendFileSync(logPath, entry);
    logSizes.set(logPath, size + entryBytes);
  } catch {
    // Best-effort logging
  }
}
