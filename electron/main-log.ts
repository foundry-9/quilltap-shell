import * as path from 'path';
import { format } from 'util';
import { appendRollingLog } from './rolling-log';

/** The main process's log file, kept beside the server's logs */
const MAIN_LOG_NAME = 'shell.log';
/** Rotate at 5 MB; keep the live log plus archives `.1` … `.4` */
const MAIN_LOG_LIMITS = { maxBytes: 5 * 1024 * 1024, maxFiles: 5 };
/** Lines held in memory until a log directory is chosen; the oldest are dropped past this */
const PENDING_MAX_LINES = 1000;

type ConsoleMethod = 'log' | 'info' | 'warn' | 'error' | 'debug';
const CONSOLE_METHODS: ConsoleMethod[] = ['log', 'info', 'warn', 'error', 'debug'];

let logPath: string | null = null;
let pending: string[] = [];
let installed = false;

function record(line: string): void {
  if (logPath) {
    appendRollingLog(logPath, line, MAIN_LOG_LIMITS);
    return;
  }
  pending.push(line);
  if (pending.length > PENDING_MAX_LINES) pending.shift();
}

/**
 * Tee the main process's console into `shell.log`. Everything still goes to
 * stdout as before. Until {@link setMainLogDir} names a directory, lines are
 * held in memory, so the early part of a launch is not lost.
 */
export function installMainLog(): void {
  if (installed) return;
  installed = true;

  for (const method of CONSOLE_METHODS) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      record(`[${new Date().toISOString()}] [${method.toUpperCase()}] ${format(...args)}`);
    };
  }
}

/**
 * Point `shell.log` at a logs directory (the instance's `logs/`, or the OS's
 * logs folder when there is no local instance) and write out anything held
 * so far. May be called again when the instance changes.
 */
export function setMainLogDir(logsDir: string): void {
  logPath = path.join(logsDir, MAIN_LOG_NAME);
  const held = pending;
  pending = [];
  for (const line of held) appendRollingLog(logPath, line, MAIN_LOG_LIMITS);
}
