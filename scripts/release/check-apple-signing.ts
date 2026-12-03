#!/usr/bin/env npx tsx
/**
 * Preflight for macOS signing and notarization: answers "would a signed,
 * notarized build succeed right now?" in a few seconds, without building
 * anything, and says what a human has to do when the answer is no.
 *
 * Two independent checks:
 *
 *   1. The Developer ID Application certificate in the keychain is present,
 *      trusted, and not expired (warns when it expires within
 *      CERT_EXPIRY_WARN_DAYS days).
 *   2. Apple's notary service accepts the App Store Connect API key. This is
 *      where an expired/unsigned Apple Developer agreement shows up (HTTP 403)
 *      as well as a revoked or mistyped key (HTTP 401). It asks for the
 *      submission history, which uploads nothing.
 *
 * Exits 1 if either check fails, 0 otherwise (warnings do not fail). In CI
 * the findings are also written as annotations and to the job summary.
 *
 * Run it after import-signing-cert.ts and write-apple-api-key.ts, which
 * provide KEYCHAIN_PATH and APPLE_API_KEY.
 *
 * Env vars:
 *   KEYCHAIN_PATH         keychain holding the certificate (optional locally;
 *                         defaults to the user's keychain search list)
 *   APPLE_API_KEY         path to the .p8 file
 *   APPLE_API_KEY_ID      the key ID
 *   APPLE_API_KEY_ISSUER  the issuer ID
 *
 * Usage:
 *   APPLE_API_KEY=... APPLE_API_KEY_ID=... APPLE_API_KEY_ISSUER=... \
 *     npx tsx scripts/release/check-apple-signing.ts
 */

import { spawnSync } from 'child_process';
import { X509Certificate } from 'crypto';
import { appendFileSync } from 'fs';

import { isCI, optionalEnv, warn } from './_lib';

const CERT_COMMON_NAME = 'Developer ID Application';
const CERT_EXPIRY_WARN_DAYS = 45;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

type Status = 'ok' | 'warning' | 'failed';

interface Finding {
  check: string;
  status: Status;
  detail: string;
  /** What a human should do about it. Absent when status is 'ok'. */
  remedy?: string;
}

if (process.platform !== 'darwin') {
  console.error('Error: check-apple-signing.ts is macOS-only.');
  process.exit(1);
}

function run(cmd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(cmd, args, { encoding: 'utf8' });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.error ? result.error.message : (result.stderr ?? ''),
  };
}

function checkCertificate(): Finding {
  const check = 'Developer ID certificate';
  const keychain = optionalEnv('KEYCHAIN_PATH');
  const keychainArgs = keychain ? [keychain] : [];
  const renew =
    'Create a new Developer ID Application certificate at ' +
    'https://developer.apple.com/account/resources/certificates, export it with its private key ' +
    'as a .p12, and update the CSC_LINK (base64 of the .p12) and CSC_KEY_PASSWORD secrets.';

  const found = run('security', ['find-certificate', '-a', '-c', CERT_COMMON_NAME, '-p', ...keychainArgs]);
  const pems = found.stdout.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  if (pems.length === 0) {
    return {
      check,
      status: 'failed',
      detail: `No "${CERT_COMMON_NAME}" certificate found in ${keychain ?? 'the keychain search list'}.`,
      remedy: renew,
    };
  }

  // Several may be present (an old one alongside its replacement); judge the
  // one that lasts longest, since that is the one worth signing with.
  const cert = pems
    .map((pem) => new X509Certificate(pem))
    .sort((a, b) => b.validToDate.getTime() - a.validToDate.getTime())[0];
  const name = /CN=([^\n]+)/.exec(cert.subject)?.[1] ?? cert.subject;
  const expires = cert.validToDate.toISOString().slice(0, 10);
  const daysLeft = Math.floor((cert.validToDate.getTime() - Date.now()) / MS_PER_DAY);

  if (daysLeft < 0) {
    return { check, status: 'failed', detail: `${name} expired on ${expires}.`, remedy: renew };
  }

  // The certificate alone is not enough: codesign needs the private key and a
  // trusted chain, which is what "valid identity" means to `security`.
  const identities = run('security', ['find-identity', '-v', '-p', 'codesigning', ...keychainArgs]);
  if (!identities.stdout.includes(CERT_COMMON_NAME)) {
    return {
      check,
      status: 'failed',
      detail: `${name} is in the keychain but is not a valid signing identity (missing private key, or revoked/untrusted).`,
      remedy: renew,
    };
  }

  if (daysLeft <= CERT_EXPIRY_WARN_DAYS) {
    return {
      check,
      status: 'warning',
      detail: `${name} expires on ${expires} (${daysLeft} days from now).`,
      remedy: renew,
    };
  }
  return { check, status: 'ok', detail: `${name}, valid until ${expires} (${daysLeft} days).` };
}

function checkNotaryService(): Finding {
  const check = 'Apple notary service';
  const key = optionalEnv('APPLE_API_KEY');
  const keyId = optionalEnv('APPLE_API_KEY_ID');
  const issuer = optionalEnv('APPLE_API_KEY_ISSUER');
  const replaceKey =
    'Create a new team key with the Developer role at ' +
    'https://appstoreconnect.apple.com/access/integrations/api and update the APPLE_API_KEY_ID, ' +
    'APPLE_API_KEY_ISSUER and APPLE_API_KEY_P8 secrets.';

  if (!key || !keyId || !issuer) {
    return {
      check,
      status: 'failed',
      detail: 'APPLE_API_KEY, APPLE_API_KEY_ID or APPLE_API_KEY_ISSUER is not set.',
      remedy: replaceKey,
    };
  }

  const result = run('xcrun', [
    'notarytool', 'history',
    '--key', key,
    '--key-id', keyId,
    '--issuer', issuer,
    '--output-format', 'json',
  ]);
  if (result.status === 0) {
    return { check, status: 'ok', detail: 'API key accepted; agreements are in effect.' };
  }

  const output = `${result.stdout}\n${result.stderr}`.trim();
  const reason = output.split('\n').find((line) => /error|status code/i.test(line))?.trim() ?? output;

  if (/\b403\b/.test(output) || /agreement/i.test(output)) {
    return {
      check,
      status: 'failed',
      detail: reason,
      remedy:
        'The Account Holder must sign in at https://developer.apple.com/account and accept the ' +
        'pending agreement shown at the top of the page (and renew the membership if it has ' +
        'lapsed), then check https://appstoreconnect.apple.com/agreements for anything else ' +
        'awaiting a signature. No secrets need to change; Apple can take a few minutes to catch up.',
    };
  }
  if (/\b401\b/.test(output) || /unauthenticated|invalid.*(credential|key|issuer)/i.test(output)) {
    return { check, status: 'failed', detail: reason, remedy: replaceKey };
  }
  return {
    check,
    status: 'failed',
    detail: reason,
    remedy: 'Not a recognised credential problem; it may be a network or Apple service fault (https://developer.apple.com/system-status). Run the check again.',
  };
}

function report(findings: Finding[]): void {
  const label: Record<Status, string> = { ok: 'OK', warning: 'WARNING', failed: 'FAILED' };

  for (const f of findings) {
    console.log(`[${label[f.status]}] ${f.check}: ${f.detail}`);
    if (f.remedy) console.log(`         To fix: ${f.remedy}`);
    const annotation = `${f.check}: ${f.detail} To fix: ${f.remedy}`;
    if (f.status === 'warning') warn(annotation);
    if (f.status === 'failed' && isCI) console.log(`::error::${annotation}`);
  }

  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    const rows = findings.map((f) => `| ${f.check} | ${label[f.status]} | ${f.detail} | ${f.remedy ?? ''} |`);
    appendFileSync(
      summaryFile,
      ['### macOS signing preflight', '', '| Check | Status | Detail | To fix |', '| --- | --- | --- | --- |', ...rows, ''].join('\n'),
    );
  }
}

const findings = [checkCertificate(), checkNotaryService()];
report(findings);

if (findings.some((f) => f.status === 'failed')) {
  console.error('macOS signing preflight failed: a release built now would ship unsigned.');
  process.exit(1);
}
console.log('macOS signing preflight passed.');
