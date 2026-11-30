/**
 * Native share (macOS): turn a page's share payload into files on disk and an
 * Electron `SharingItem`.
 *
 * The contract lives in quilltap-server's
 * `docs/developer/features/native-share-shell-contract.md`. The payload comes
 * from a web page and is treated as untrusted: file URLs must share the app's
 * origin, filenames are sanitised, and every file lands under
 * `<temp>/quilltap-share/<uuid>/`.
 *
 * This module holds no window state. `main.ts` supplies the base URL, a fetch
 * function (the main window's `session.fetch`) and the temp root.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { SharingItem } from 'electron';

/** Name of the folder, under the temp root, that holds every share */
const SHARE_ROOT_NAME = 'quilltap-share';

/** Most files one share may carry */
export const MAX_SHARE_FILES = 10;

/** Share folders older than this are swept before each share */
const STALE_SHARE_MS = 60 * 60 * 1000;

/** Longest filename kept, in characters */
const MAX_FILENAME_LENGTH = 200;

/** Name used when nothing usable is left of a filename */
const FALLBACK_FILENAME = 'Shared file';

/** Extensions added to an extensionless name, by response Content-Type */
const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
};

/** A failure with a short, page-safe reason (the `error` of the result) */
export class ShareError extends Error {}

/** The fetch the downloads use: the main window session's `fetch` */
export type ShareFetch = (url: string) => Promise<Response>;

/** What `prepareShare` needs from the main process */
export interface ShareDeps {
  /** The app's origin (`serverBaseUrl()`) */
  baseUrl: string;
  /** Fetch bound to the main window's session */
  fetchFn: ShareFetch;
  /** `app.getPath('temp')` */
  tempRoot: string;
}

/** A payload that has passed validation, with bytes normalised to Buffers */
export interface ValidatedShare {
  text?: string;
  url?: string;
  files: Array<{ filename?: string; url?: string; data?: Buffer }>;
  anchor?: { x: number; y: number };
}

/** A share ready to be shown */
export interface PreparedShare {
  item: SharingItem;
  /** The share's own folder; remove it if showing the menu fails */
  dir: string;
}

/** How the image context menu should share a given `srcURL` (contract §5) */
export type ImageSource =
  | { kind: 'file'; url: string }
  | { kind: 'data'; dataUrl: string }
  | { kind: 'link'; url: string }
  | { kind: 'none' };

/** The folder that holds every share */
export function shareRoot(tempRoot: string): string {
  return path.join(tempRoot, SHARE_ROOT_NAME);
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function toBuffer(data: unknown): Buffer | null {
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

/**
 * Check a payload from the page. Returns the normalised payload, or throws a
 * ShareError carrying the contract's error string.
 */
export function validatePayload(payload: unknown): ValidatedShare {
  if (!payload || typeof payload !== 'object') throw new ShareError('nothing-to-share');
  const raw = payload as Record<string, unknown>;

  const validated: ValidatedShare = { files: [] };

  if (raw.text !== undefined && raw.text !== null) {
    if (typeof raw.text !== 'string') throw new ShareError('invalid-text');
    if (raw.text.length > 0) validated.text = raw.text;
  }

  if (raw.url !== undefined && raw.url !== null && raw.url !== '') {
    if (typeof raw.url !== 'string' || !isHttpUrl(raw.url)) throw new ShareError('invalid-url');
    validated.url = raw.url;
  }

  if (raw.files !== undefined && raw.files !== null) {
    if (!Array.isArray(raw.files)) throw new ShareError('invalid-files');
    if (raw.files.length > MAX_SHARE_FILES) throw new ShareError('too-many-files');
    for (const entry of raw.files as unknown[]) {
      if (!entry || typeof entry !== 'object') throw new ShareError('invalid-file');
      const file = entry as Record<string, unknown>;
      if (file.filename !== undefined && typeof file.filename !== 'string') {
        throw new ShareError('invalid-file');
      }
      const hasUrl = file.url !== undefined && file.url !== null;
      const hasData = file.data !== undefined && file.data !== null;
      if (hasUrl === hasData) throw new ShareError('invalid-file');
      if (hasUrl) {
        if (typeof file.url !== 'string') throw new ShareError('invalid-file');
        validated.files.push({ filename: file.filename as string | undefined, url: file.url });
      } else {
        const data = toBuffer(file.data);
        if (!data) throw new ShareError('invalid-file');
        validated.files.push({ filename: file.filename as string | undefined, data });
      }
    }
  }

  if (raw.anchor !== undefined && raw.anchor !== null) {
    const anchor = raw.anchor as Record<string, unknown>;
    if (
      typeof anchor !== 'object' ||
      typeof anchor.x !== 'number' || !Number.isFinite(anchor.x) ||
      typeof anchor.y !== 'number' || !Number.isFinite(anchor.y)
    ) {
      throw new ShareError('invalid-anchor');
    }
    validated.anchor = { x: anchor.x, y: anchor.y };
  }

  if (!validated.text && !validated.url && validated.files.length === 0) {
    throw new ShareError('nothing-to-share');
  }
  return validated;
}

/**
 * Resolve a file URL against the app's base and accept it only when it has the
 * same origin. Throws 'foreign-url' otherwise.
 */
export function resolveSameOriginUrl(url: string, baseUrl: string): string {
  let resolved: URL;
  let base: URL;
  try {
    base = new URL(baseUrl);
    resolved = new URL(url, base);
  } catch {
    throw new ShareError('foreign-url');
  }
  if (resolved.origin !== base.origin) throw new ShareError('foreign-url');
  return resolved.toString();
}

/** Make a filename safe to write: no directories, separators, colons or control characters */
export function sanitizeFilename(name: string | undefined): string {
  if (!name) return FALLBACK_FILENAME;
  let cleaned = path.basename(name.replace(/\\/g, '/'));
  // eslint-disable-next-line no-control-regex
  cleaned = cleaned.replace(/[/\\:\u0000-\u001f\u007f]/g, '_').trim();
  if (cleaned.length > MAX_FILENAME_LENGTH) {
    const ext = path.extname(cleaned);
    // Keep a sane extension through the cut
    const keepExt = ext.length > 0 && ext.length <= 16 ? ext : '';
    cleaned = cleaned.slice(0, MAX_FILENAME_LENGTH - keepExt.length) + keepExt;
  }
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return FALLBACK_FILENAME;
  return cleaned;
}

/** Read a filename from Content-Disposition, preferring `filename*` over `filename` */
export function filenameFromContentDisposition(header: string | null): string | undefined {
  if (!header) return undefined;

  const star = /filename\*\s*=\s*([^;]+)/i.exec(header);
  if (star) {
    const value = star[1].trim().replace(/^"|"$/g, '');
    // RFC 5987: charset'language'percent-encoded
    const encoded = /^[^']*'[^']*'(.*)$/.exec(value);
    try {
      const decoded = decodeURIComponent(encoded ? encoded[1] : value);
      if (decoded) return decoded;
    } catch {
      // fall through to the plain filename
    }
  }

  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(header);
  if (plain) {
    const value = (plain[1] !== undefined ? plain[1].replace(/\\(.)/g, '$1') : plain[2]).trim();
    if (value) return value;
  }
  return undefined;
}

/** Last segment of a URL's path, percent-decoded, or undefined when there is none */
function filenameFromUrl(url: string): string | undefined {
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (!last) return undefined;
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  } catch {
    return undefined;
  }
}

/**
 * Choose the final filename: the payload's, else Content-Disposition, else the
 * URL's last path segment. Sanitised, with an extension added from the
 * Content-Type when the name has none.
 */
export function chooseFilename(
  given: string | undefined,
  response: { headers: { get(name: string): string | null } } | null,
  url: string | undefined,
): string {
  const candidate =
    (given && given.trim() !== '' ? given : undefined) ??
    filenameFromContentDisposition(response?.headers.get('content-disposition') ?? null) ??
    (url ? filenameFromUrl(url) : undefined);
  let name = sanitizeFilename(candidate);
  if (path.extname(name) === '') {
    const contentType = (response?.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const ext = EXTENSION_BY_CONTENT_TYPE[contentType];
    if (ext) name += ext;
  }
  return name;
}

/** A path in `dir` for `name` that does not yet exist ("name (2).ext" and so on) */
function uniquePath(dir: string, name: string): string {
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  let candidate = path.join(dir, name);
  for (let n = 2; fs.existsSync(candidate); n += 1) {
    candidate = path.join(dir, `${stem} (${n})${ext}`);
  }
  return candidate;
}

/**
 * Download a same-origin URL into `dir`, streaming the body to disk. Returns
 * the written path. Throws ShareError('HTTP <status>') on a non-2xx answer.
 */
export async function downloadToDir(
  dir: string,
  url: string,
  baseUrl: string,
  fetchFn: ShareFetch,
  givenName?: string,
): Promise<string> {
  const resolved = resolveSameOriginUrl(url, baseUrl);
  const response = await fetchFn(resolved);
  if (!response.ok) throw new ShareError(`HTTP ${response.status}`);
  if (!response.body) throw new ShareError('empty-response');

  const target = uniquePath(dir, chooseFilename(givenName, response, resolved));
  await pipeline(
    Readable.fromWeb(response.body as import('stream/web').ReadableStream),
    fs.createWriteStream(target),
  );
  return target;
}

/** Write bytes made in the page into `dir` under a safe name. Returns the written path. */
export function writeDataToDir(dir: string, data: Buffer, givenName?: string): string {
  const target = uniquePath(dir, chooseFilename(givenName, null, undefined));
  fs.writeFileSync(target, data);
  return target;
}

/** Build the Electron SharingItem, leaving out empty arrays */
export function buildSharingItem(parts: { filePaths: string[]; text?: string; url?: string }): SharingItem {
  const item: SharingItem = {};
  if (parts.filePaths.length > 0) item.filePaths = parts.filePaths;
  if (parts.text) item.texts = [parts.text];
  if (parts.url) item.urls = [parts.url];
  return item;
}

/**
 * Validate a payload, put its files in a fresh `<temp>/quilltap-share/<uuid>/`
 * and build the SharingItem. On any failure the folder is removed and the
 * ShareError (or other error) propagates.
 */
export async function prepareShare(payload: unknown, deps: ShareDeps): Promise<PreparedShare & { anchor?: { x: number; y: number } }> {
  const validated = validatePayload(payload);

  // Refuse foreign file URLs before anything touches the disk
  for (const file of validated.files) {
    if (file.url !== undefined) resolveSameOriginUrl(file.url, deps.baseUrl);
  }

  const dir = path.join(shareRoot(deps.tempRoot), crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  try {
    const filePaths: string[] = [];
    for (const file of validated.files) {
      if (file.url !== undefined) {
        filePaths.push(await downloadToDir(dir, file.url, deps.baseUrl, deps.fetchFn, file.filename));
      } else if (file.data) {
        filePaths.push(writeDataToDir(dir, file.data, file.filename));
      }
    }
    return {
      item: buildSharingItem({ filePaths, text: validated.text, url: validated.url }),
      dir,
      anchor: validated.anchor,
    };
  } catch (err) {
    removeShareDir(dir);
    throw err;
  }
}

/** Remove one share's folder, ignoring a folder that is already gone */
export function removeShareDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    console.warn(`[Share] Could not remove ${dir}:`, err);
  }
}

/**
 * Sweep the share folder. With no `olderThanMs`, the whole folder goes (start
 * and quit); with one, only entries last modified longer ago than that.
 */
export function sweepShareFolder(tempRoot: string, olderThanMs?: number): void {
  const root = shareRoot(tempRoot);
  if (olderThanMs === undefined) {
    removeShareDir(root);
    return;
  }
  let entries: string[];
  try {
    entries = fs.readdirSync(root);
  } catch {
    return;
  }
  const cutoff = Date.now() - olderThanMs;
  for (const entry of entries) {
    const entryPath = path.join(root, entry);
    try {
      if (fs.statSync(entryPath).mtimeMs < cutoff) removeShareDir(entryPath);
    } catch {
      // vanished between listing and stat; nothing to do
    }
  }
}

/** Remove share folders more than an hour old (run before each share) */
export function sweepStaleShares(tempRoot: string): void {
  sweepShareFolder(tempRoot, STALE_SHARE_MS);
}

/** Classify an image's `srcURL` for the right-click Share… entry (contract §5) */
export function classifyImageSource(srcURL: string | undefined, baseUrl: string): ImageSource {
  if (!srcURL) return { kind: 'none' };
  if (srcURL.startsWith('data:')) return { kind: 'data', dataUrl: srcURL };
  let parsed: URL;
  try {
    parsed = new URL(srcURL);
  } catch {
    return { kind: 'none' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { kind: 'none' };
  try {
    if (parsed.origin === new URL(baseUrl).origin) return { kind: 'file', url: parsed.toString() };
  } catch {
    // an unusable base means nothing is same-origin; fall through to a link
  }
  return { kind: 'link', url: parsed.toString() };
}
