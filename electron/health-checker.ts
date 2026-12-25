import * as http from 'http';
import * as https from 'https';
import {
  HEALTH_URL,
  HEALTH_POLL_INTERVAL_MS,
  HEALTH_MAX_ATTEMPTS,
} from './constants';
import { HealthStatus } from './types';

/**
 * Longest reason taken from a server's answer, in characters. The server's own
 * lock messages run past 500 with a long data path and end with the remedy, so
 * this is only a bound against a broken or hostile server.
 */
const MAX_REASON_LENGTH = 2000;

/** A non-empty string from a server's answer, trimmed and capped; otherwise undefined */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text === '') return undefined;
  return text.length > MAX_REASON_LENGTH ? text.substring(0, MAX_REASON_LENGTH) + '...' : text;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

/**
 * Turn a parsed answer from `GET /api/health` into a HealthStatus. The answer
 * may come from a server the shell did not start, so every field is checked.
 */
export function parseHealthAnswer(data: unknown, attempt: number): HealthStatus {
  const answer = recordOf(data);
  switch (answer.status) {
    case 'healthy':
    case 'degraded':
      return { status: answer.status, attempts: attempt };
    case 'locked':
      return { status: 'locked', attempts: attempt, dbKeyState: textOf(answer.dbKeyState) };
    case 'lock-conflict':
      return {
        status: 'lock-conflict',
        attempts: attempt,
        errorMessage: textOf(recordOf(answer.lockConflict).message),
      };
    case 'version-blocked': {
      const block = recordOf(answer.versionBlock);
      const current = textOf(block.currentVersion);
      const highest = textOf(block.highestVersion);
      return {
        status: 'version-blocked',
        attempts: attempt,
        errorMessage: current && highest
          ? `The server is version ${current}; the data was last kept by version ${highest}.`
          : undefined,
      };
    }
    default:
      return {
        status: 'unhealthy',
        attempts: attempt,
        startupPhase: textOf(answer.startupPhase),
        errorMessage: textOf(answer.errorMessage),
      };
  }
}

/**
 * Whether the server answered that its start-up has stopped for good: an
 * instance-lock conflict, a version block, or the `failed` phase. Waiting
 * longer will not change the answer.
 */
export function hasStartupStopped(status: HealthStatus): boolean {
  return status.status === 'lock-conflict'
    || status.status === 'version-blocked'
    || (status.status === 'unhealthy' && status.startupPhase === 'failed');
}

/**
 * What to tell the user about a start-up that has stopped for good, with the
 * server's own reason when it gave one. Null for any other status.
 */
export function describeStartupStop(status: HealthStatus): string | null {
  if (!hasStartupStopped(status)) return null;
  const reason = status.errorMessage ? `\n\nThe server's account of it: ${status.errorMessage}` : '';
  if (status.status === 'lock-conflict') {
    // The lock may be held, unreadable or half-written; the server's account says which
    return 'The server is up, but the lock upon this data stands in its way, and it declines to open the books.' +
      (reason || '\n\nIt gave no particulars; another Quilltap may already have this data in hand.');
  }
  if (status.status === 'version-blocked') {
    return 'The server is up, but this data was last kept by a newer version of Quilltap, ' +
      'and the server declines to touch it. Only that version or a later one will do.' + reason;
  }
  return 'The server is up and answering, but its start-up came to grief and it will go no further.' +
    (reason || '\n\nIt gave no reason; the server\'s logs may be more forthcoming.');
}

/**
 * Polls the Quilltap health endpoint until the server is ready.
 */
export class HealthChecker {
  private healthUrl: string;

  constructor(healthUrl?: string) {
    this.healthUrl = healthUrl || HEALTH_URL;
  }
  /**
   * Poll the health endpoint until healthy or max attempts reached.
   * Accepts 'degraded' as good enough to proceed. Returns at once when the
   * server says its start-up has stopped for good (see `hasStartupStopped`);
   * a server that is still starting is waited for.
   */
  async waitForHealthy(
    maxAttempts: number = HEALTH_MAX_ATTEMPTS,
    intervalMs: number = HEALTH_POLL_INTERVAL_MS,
    onProgress?: (status: HealthStatus) => void,
    shouldAbort?: () => string | null,
  ): Promise<HealthStatus> {
    let lastError: string | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Check if caller wants to abort early (e.g. fatal error detected)
      if (shouldAbort) {
        const abortReason = shouldAbort();
        if (abortReason) {
          return {
            status: 'unhealthy',
            attempts: attempt,
            error: abortReason,
          };
        }
      }

      const status = await this.checkHealth(attempt);
      lastError = status.error;

      if (onProgress) {
        onProgress(status);
      }

      if (status.status === 'healthy' || status.status === 'degraded' || status.status === 'locked') {
        return status;
      }

      if (hasStartupStopped(status)) {
        return status;
      }

      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    }

    return {
      status: 'unreachable',
      attempts: maxAttempts,
      error: lastError ?? `Health check timed out after ${maxAttempts} attempts`,
    };
  }

  /** Single health check attempt */
  private checkHealth(attempt: number): Promise<HealthStatus> {
    return new Promise((resolve) => {
      const get = this.healthUrl.startsWith('https:') ? https.get : http.get;
      const request = get(this.healthUrl, { timeout: 5000 }, (response) => {
        let body = '';

        response.on('data', (chunk: Buffer) => {
          body += chunk.toString();
        });

        response.on('end', () => {
          try {
            resolve(parseHealthAnswer(JSON.parse(body), attempt));
          } catch {
            // Include a snippet of the actual response for diagnostics
            const preview = body.length > 200 ? body.substring(0, 200) + '...' : body;
            const statusCode = response.statusCode;
            resolve({
              status: 'unhealthy',
              attempts: attempt,
              error: `Invalid JSON from health endpoint (HTTP ${statusCode}): ${preview}`,
            });
          }
        });
      });

      request.on('error', () => {
        resolve({
          status: 'unreachable',
          attempts: attempt,
          error: 'Connection refused',
        });
      });

      request.on('timeout', () => {
        request.destroy();
        resolve({
          status: 'unreachable',
          attempts: attempt,
          error: 'Request timed out',
        });
      });
    });
  }
}
