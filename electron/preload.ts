import { contextBridge, ipcRenderer } from 'electron';
import { SplashUpdate, DirectoryInfo, SharePayload, ShareResult } from './types';

/**
 * The page's current navigation handler. Only one is kept: a new registration
 * replaces the old, and a reload discards it along with the page.
 */
let navHandler: ((itemId: string) => void) | null = null;

ipcRenderer.on('quilltap:navigate', (_event, itemId: unknown) => {
  if (typeof navHandler === 'function') navHandler(String(itemId));
});

contextBridge.exposeInMainWorld('quilltap', {
  // --- Native navigation menus ---
  /**
   * Register the page's handler for navigation menu clicks. Returns an
   * unsubscribe that clears the handler only if it is still the current one.
   */
  onNavigate: (handler: (itemId: string) => void): (() => void) => {
    navHandler = handler;
    ipcRenderer.send('quilltap:nav-handler', true);
    return () => {
      if (navHandler === handler) {
        navHandler = null;
        ipcRenderer.send('quilltap:nav-handler', false);
      }
    };
  },

  // --- Existing splash lifecycle ---
  onUpdate: (callback: (data: SplashUpdate) => void) => {
    ipcRenderer.on('splash:update', (_event, data: SplashUpdate) => callback(data));
  },
  onError: (callback: (data: SplashUpdate) => void) => {
    ipcRenderer.on('splash:error', (_event, data: SplashUpdate) => callback(data));
  },
  retry: () => ipcRenderer.send('splash:retry'),
  quit: () => ipcRenderer.send('splash:quit'),

  // --- Directory chooser ---
  /** Request the current directory list and settings */
  getDirectories: (): Promise<DirectoryInfo> => ipcRenderer.invoke('splash:get-directories'),
  /** Open native folder picker and return chosen path (or empty string if cancelled) */
  selectDirectory: (): Promise<string> => ipcRenderer.invoke('splash:select-directory'),
  /** Set the runtime mode (docker, embedded, or remote) */
  setRuntimeMode: (mode: string) => ipcRenderer.send('splash:set-runtime-mode', mode),
  /** Set the server version to use ('latest', 'latest-dev', or a specific tag) */
  setServerVersion: (version: string) => ipcRenderer.send('splash:set-server-version', version),
  /** Toggle pre-release version visibility in the version selector */
  setShowPrerelease: (enabled: boolean) => ipcRenderer.send('splash:set-show-prerelease', enabled),
  /** Toggle whether a shell-spawned server listens on all interfaces (true) or loopback only (false) */
  setExposeToNetwork: (enabled: boolean) => ipcRenderer.send('splash:set-expose-to-network', enabled),
  /** Accept an upgrade prompt — switches pinned version to the offered one */
  acceptUpgrade: (version: string) => ipcRenderer.send('splash:accept-upgrade', version),
  /** Decline an upgrade prompt — suppresses the prompt for this version */
  declineUpgrade: (version: string) => ipcRenderer.send('splash:decline-upgrade', version),
  /** Delete a directory with confirmation action ('config-only' or 'config-and-data') */
  deleteDirectory: (dirPath: string, action: string): Promise<boolean> =>
    ipcRenderer.invoke('splash:delete-directory', dirPath, action),
  /** Rename a directory's display name */
  renameDirectory: (dirPath: string, newName: string): Promise<boolean> =>
    ipcRenderer.invoke('splash:rename-directory', dirPath, newName),
  /** Save chosen directory and begin startup */
  startWithDirectory: (dirPath: string) => ipcRenderer.send('splash:start', dirPath),
  /** Save the remote server URL and connect to it */
  startRemote: (url: string) => ipcRenderer.send('splash:start-remote', url),
  /** Toggle auto-start preference */
  setAutoStart: (enabled: boolean) => ipcRenderer.send('splash:set-auto-start', enabled),
  /** Interrupt auto-start to show directory chooser */
  showDirectoryChooser: () => ipcRenderer.send('splash:show-chooser'),
  /** Receive updated directory info from main process */
  onDirectories: (callback: (data: DirectoryInfo) => void) => {
    ipcRenderer.on('splash:directories', (_event, data: DirectoryInfo) => callback(data));
  },

  // --- File downloads (used by main app window) ---
  /** Save file data to disk via native save dialog (for blobs already in memory) */
  saveFile: (data: ArrayBuffer, filename: string): Promise<boolean> =>
    ipcRenderer.invoke('app:save-file', data, filename),
  /** Download a URL to disk via native save dialog (streams to disk, no memory pressure) */
  downloadUrl: (url: string): Promise<void> =>
    ipcRenderer.invoke('app:download-url', url),

  // --- File system ---
  /** Open a path in the host's file browser */
  openPath: (dirPath: string): Promise<void> =>
    ipcRenderer.invoke('app:open-path', dirPath),

  // --- Clipboard ---
  /** Copy an image (as a data URL) to the system clipboard */
  copyImageToClipboard: (dataUrl: string): Promise<boolean> =>
    ipcRenderer.invoke('app:copy-image-to-clipboard', dataUrl),

  // --- Native share (macOS only: present only where it works) ---
  ...(process.platform === 'darwin'
    ? {
        /** Show the system share menu for text, a link and/or files */
        share: (payload: SharePayload): Promise<ShareResult> =>
          ipcRenderer.invoke('app:share', payload),
      }
    : {}),

  // --- Workspace ---
  /** Explicitly apply quarantine markers to a workspace file */
  applyQuarantine: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('workspace:apply-quarantine', filePath),

  // --- Spellcheck ---
  /** Replace the Quilltap-managed dictionary with the given words (diff applied internally) */
  setDictionaryWords: (words: string[]): Promise<void> =>
    ipcRenderer.invoke('spellcheck:set-dictionary-words', words),
  /** Set the spellchecker language list (invalid codes are silently dropped with a warning) */
  setSpellCheckerLanguages: (codes: string[]): Promise<void> =>
    ipcRenderer.invoke('spellcheck:set-languages', codes),
  /** Inspect the current spellchecker state */
  getSpellCheckerStatus: (): Promise<{ enabled: boolean; languages: string[]; availableLanguages: string[] }> =>
    ipcRenderer.invoke('spellcheck:get-status'),
});
