/**
 * How the shell reads `GET /api/health`: which answers end the wait at once,
 * which are waited through, and what the user is told (issue #5).
 */

import { after, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as http from 'http';
import { AddressInfo } from 'net';
import {
  describeStartupStop,
  hasStartupStopped,
  HealthChecker,
  parseHealthAnswer,
} from '../electron/health-checker';

interface Answer {
  code: number;
  body: unknown;
}

const servers: http.Server[] = [];
after(() => {
  for (const server of servers) server.close();
});

/** A server whose nth health answer is `answers[n]`, the last one repeating; returns its URL and a request counter */
async function serve(answers: Answer[]): Promise<{ url: string; requests: () => number }> {
  let count = 0;
  const server = http.createServer((_req, res) => {
    const answer = answers[Math.min(count, answers.length - 1)];
    count += 1;
    res.writeHead(answer.code, { 'Content-Type': 'application/json' });
    res.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/api/health`, requests: () => count };
}

const FAILED: Answer = {
  code: 503,
  body: { status: 'unhealthy', startupPhase: 'failed', errorMessage: 'Example reason' },
};
const MIGRATING: Answer = { code: 503, body: { status: 'unhealthy', startupPhase: 'migrations' } };
const HEALTHY: Answer = { code: 200, body: { status: 'healthy' } };

describe('HealthChecker.waitForHealthy', () => {
  it('stops at the first answer when start-up has failed, keeping the reason', async () => {
    const { url, requests } = await serve([FAILED]);
    const status = await new HealthChecker(url).waitForHealthy(5, 5);
    assert.equal(status.status, 'unhealthy');
    assert.equal(status.startupPhase, 'failed');
    assert.equal(status.errorMessage, 'Example reason');
    assert.equal(status.attempts, 1);
    assert.equal(requests(), 1);
  });

  it('keeps waiting while start-up is still running', async () => {
    const { url, requests } = await serve([MIGRATING]);
    const status = await new HealthChecker(url).waitForHealthy(3, 5);
    assert.equal(status.status, 'unreachable');
    assert.equal(status.attempts, 3);
    assert.equal(requests(), 3);
  });

  it('waits through start-up and returns once the server is healthy', async () => {
    const { url, requests } = await serve([MIGRATING, MIGRATING, HEALTHY]);
    const status = await new HealthChecker(url).waitForHealthy(10, 5);
    assert.equal(status.status, 'healthy');
    assert.equal(status.attempts, 3);
    assert.equal(requests(), 3);
  });

  it('stops at once on a 409 version block', async () => {
    const { url, requests } = await serve([{
      code: 409,
      body: { status: 'version-blocked', versionBlock: { currentVersion: '5.0.0', highestVersion: '5.1.0' } },
    }]);
    const status = await new HealthChecker(url).waitForHealthy(5, 5);
    assert.equal(status.status, 'version-blocked');
    assert.match(status.errorMessage ?? '', /5\.0\.0.*5\.1\.0/);
    assert.equal(requests(), 1);
  });

  it('stops at once on a 409 lock conflict', async () => {
    const { url, requests } = await serve([{
      code: 409,
      body: { status: 'lock-conflict', lockConflict: { kind: 'held', message: 'Held by PID 42', pid: 42 } },
    }]);
    const status = await new HealthChecker(url).waitForHealthy(5, 5);
    assert.equal(status.status, 'lock-conflict');
    assert.equal(status.errorMessage, 'Held by PID 42');
    assert.equal(requests(), 1);
  });

  it('returns a locked server with its key state', async () => {
    const { url } = await serve([{ code: 423, body: { status: 'locked', dbKeyState: 'needs-passphrase' } }]);
    const status = await new HealthChecker(url).waitForHealthy(5, 5);
    assert.equal(status.status, 'locked');
    assert.equal(status.dbKeyState, 'needs-passphrase');
  });

  it('polls on through answers that are not JSON', async () => {
    const { url, requests } = await serve([{ code: 502, body: '<html>Bad Gateway</html>' }, HEALTHY]);
    const status = await new HealthChecker(url).waitForHealthy(5, 5);
    assert.equal(status.status, 'healthy');
    assert.equal(requests(), 2);
  });

  it('honours shouldAbort before asking the server', async () => {
    const { url, requests } = await serve([HEALTHY]);
    const status = await new HealthChecker(url).waitForHealthy(5, 5, undefined, () => 'Fatal error');
    assert.equal(status.status, 'unhealthy');
    assert.equal(status.error, 'Fatal error');
    assert.equal(requests(), 0);
  });
});

describe('parseHealthAnswer', () => {
  it('treats an unknown or missing status as unhealthy and not final', () => {
    for (const data of [null, 'healthy', 7, {}, { status: 'mystery' }, { status: 'unhealthy' }]) {
      const status = parseHealthAnswer(data, 1);
      assert.equal(status.status, 'unhealthy');
      assert.equal(hasStartupStopped(status), false);
    }
  });

  it('ignores reasons that are not text, and caps long ones', () => {
    const odd = parseHealthAnswer({ status: 'unhealthy', startupPhase: 'failed', errorMessage: { a: 1 } }, 1);
    assert.equal(odd.errorMessage, undefined);
    assert.equal(hasStartupStopped(odd), true);

    const long = parseHealthAnswer({ status: 'lock-conflict', lockConflict: { message: 'x'.repeat(5000) } }, 1);
    assert.ok((long.errorMessage ?? '').length < 2100);

    const remedy = 'x'.repeat(900) + ' the lock file can be removed.';
    const kept = parseHealthAnswer({ status: 'lock-conflict', lockConflict: { kind: 'unreadable', message: remedy } }, 1);
    assert.equal(kept.errorMessage, remedy);
  });

  it('does not take a version block without both versions as a reason', () => {
    const status = parseHealthAnswer({ status: 'version-blocked', versionBlock: { currentVersion: '5.0.0' } }, 1);
    assert.equal(status.errorMessage, undefined);
    assert.equal(hasStartupStopped(status), true);
  });
});

describe('describeStartupStop', () => {
  it('says nothing for a server that is running or still starting', () => {
    assert.equal(describeStartupStop({ status: 'healthy', attempts: 1 }), null);
    assert.equal(describeStartupStop({ status: 'locked', attempts: 1 }), null);
    assert.equal(describeStartupStop({ status: 'unreachable', attempts: 1 }), null);
    assert.equal(describeStartupStop({ status: 'unhealthy', attempts: 1, startupPhase: 'migrations' }), null);
  });

  it('carries the server\'s reason for each kind of stop', () => {
    for (const status of ['lock-conflict', 'version-blocked'] as const) {
      assert.match(describeStartupStop({ status, attempts: 1, errorMessage: 'Example reason' }) ?? '', /Example reason/);
    }
    assert.match(
      describeStartupStop({ status: 'unhealthy', attempts: 1, startupPhase: 'failed', errorMessage: 'Example reason' }) ?? '',
      /Example reason/,
    );
  });

  it('does not blame another process for a lock conflict; the server\'s account says what kind it is', () => {
    const text = describeStartupStop({ status: 'lock-conflict', attempts: 1, errorMessage: 'The lock file could not be read.' }) ?? '';
    assert.doesNotMatch(text, /Close the other/);
    assert.match(text, /could not be read/);
  });

  it('still says something when a failed start-up gave no reason', () => {
    const text = describeStartupStop({ status: 'unhealthy', attempts: 1, startupPhase: 'failed' });
    assert.match(text ?? '', /gave no reason/);
  });
});
