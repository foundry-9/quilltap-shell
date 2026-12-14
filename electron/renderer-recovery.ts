import { BrowserWindow, dialog } from 'electron';

/** This many crashes inside {@link CRASH_WINDOW_MS} counts as a crash loop */
const CRASH_LOOP_LIMIT = 3;
const CRASH_WINDOW_MS = 2 * 60 * 1000;

export interface RendererRecoveryOptions {
  /** Origin of the Quilltap server; only pages under it are worth reloading */
  baseUrl: string;
  /** The page the window first loads, used until it navigates somewhere else */
  initialUrl: string;
  /** True once the app is quitting, when a dying renderer is expected and left alone */
  isQuitting: () => boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A self-contained page for when the renderer keeps falling over; its button goes back to `url` */
function crashLoopPage(url: string, reason: string): string {
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Quilltap</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: -apple-system, system-ui, sans-serif; display: flex; align-items: center;
         justify-content: center; min-height: 100vh; margin: 0; }
  main { max-width: 34rem; padding: 2rem; line-height: 1.5; }
  h1 { font-weight: 600; font-size: 1.4rem; }
  code { font-size: 0.9em; }
  a.button { display: inline-block; margin-top: 1rem; padding: 0.55rem 1.4rem; border-radius: 6px;
             background: #6b4f2a; color: #fff; text-decoration: none; }
</style></head>
<body><main>
  <h1>The page has taken to its bed</h1>
  <p>It has fallen over ${CRASH_LOOP_LIMIT} times in ${CRASH_WINDOW_MS / 60000} minutes, and rather than prop it up again
  only to watch it topple, the shell has left it lying down. The server is quite unharmed and still
  at its post.</p>
  <p>When you are ready to try again, the button below will fetch the page afresh. Should it keep
  collapsing, <code>shell.log</code> in your instance's <code>logs</code> folder holds the particulars.
  (Last reason given: <code>${escapeHtml(reason)}</code>.)</p>
  <a class="button" href="${escapeHtml(url)}">Reload</a>
</main></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/**
 * Keep the main window alive when its renderer dies or hangs. A crashed
 * renderer is reloaded at the page it was on, with a short notice; a renderer
 * that crashes {@link CRASH_LOOP_LIMIT} times inside {@link CRASH_WINDOW_MS}
 * gets an error page with a Reload button instead of another reload. A hung
 * renderer earns an offer to reload it.
 */
export function attachRendererRecovery(win: BrowserWindow, options: RendererRecoveryOptions): void {
  const { baseUrl, isQuitting } = options;
  const wc = win.webContents;

  let lastUrl = options.initialUrl;
  let crashTimes: number[] = [];
  let showingCrashPage = false;
  let reloadRequestedByUser = false;
  let hangPrompt: AbortController | null = null;

  const rememberUrl = (url: string) => {
    if (!url.startsWith(baseUrl)) return;
    lastUrl = url;
    if (showingCrashPage) {
      // The user pressed Reload on the crash page: start counting afresh
      showingCrashPage = false;
      crashTimes = [];
    }
  };
  wc.on('did-navigate', (_event, url) => rememberUrl(url));
  wc.on('did-navigate-in-page', (_event, url) => rememberUrl(url));

  wc.on('render-process-gone', (_event, details) => {
    console.error(`[Renderer] Process gone: reason=${details.reason} exitCode=${details.exitCode}`);
    hangPrompt?.abort();

    if (details.reason === 'clean-exit' || isQuitting() || win.isDestroyed()) return;

    if (reloadRequestedByUser) {
      reloadRequestedByUser = false;
      console.log('[Renderer] Reloading at the user\'s request:', lastUrl);
      void wc.loadURL(lastUrl);
      return;
    }

    const now = Date.now();
    crashTimes = crashTimes.filter((t) => now - t < CRASH_WINDOW_MS);
    crashTimes.push(now);

    if (crashTimes.length >= CRASH_LOOP_LIMIT) {
      console.error(`[Renderer] ${crashTimes.length} crashes within ${CRASH_WINDOW_MS / 1000}s — showing the crash page instead of reloading`);
      showingCrashPage = true;
      void wc.loadURL(crashLoopPage(lastUrl, details.reason));
      return;
    }

    console.log('[Renderer] Reloading after crash:', lastUrl);
    wc.once('did-finish-load', () => {
      if (win.isDestroyed()) return;
      void dialog.showMessageBox(win, {
        type: 'warning',
        message: 'The page took a tumble',
        detail:
          `The window's page came to grief (${details.reason}) and has been set back on its feet. ` +
          'The server was never troubled, but anything typed and not yet sent may have gone with it.',
        buttons: ['Carry on'],
      });
    });
    void wc.loadURL(lastUrl);
  });

  win.on('unresponsive', () => {
    if (hangPrompt || isQuitting()) return;
    console.warn('[Renderer] Window is unresponsive');

    const controller = new AbortController();
    hangPrompt = controller;
    dialog.showMessageBox(win, {
      type: 'warning',
      message: 'The page has gone rather quiet',
      detail:
        'It has stopped answering. You may wait to see whether it collects itself, ' +
        'or reload it, at the cost of anything typed and not yet sent.',
      buttons: ['Wait', 'Reload'],
      defaultId: 0,
      cancelId: 0,
      signal: controller.signal,
    }).then(({ response }) => {
      if (hangPrompt === controller) hangPrompt = null;
      if (response !== 1 || controller.signal.aborted || win.isDestroyed()) return;
      console.log('[Renderer] User chose to reload the unresponsive page');
      // The crash handler does the reloading once the hung renderer is gone
      reloadRequestedByUser = true;
      wc.forcefullyCrashRenderer();
    }).catch(() => {
      if (hangPrompt === controller) hangPrompt = null;
    });
  });

  win.on('responsive', () => {
    if (!hangPrompt) return;
    console.log('[Renderer] Window is responsive again');
    hangPrompt.abort();
    hangPrompt = null;
  });
}
