# Quilltap Electron Shell Changelog

## 4.2.14

### Changes

- **A server that has given up is taken at its word (Docker and Remote modes)**: From 5.0.1 the server answers its health check truthfully, which is to say that after a start-up has come to grief it reports itself unhealthy, names the phase as `failed` and, when it has one, gives the reason. The shell, hearing only "unhealthy", took this for a server still getting dressed and went on knocking: sixty times over two minutes in Docker mode, fifteen in Remote, after which it announced in Remote mode that the server could not be reached, when the server had been reached at the first knock and had explained itself at some length. The shell now stops at the first such answer and shows the server's own account of the matter on the splash screen, with the container's recent log beneath it in Docker mode and the address in Remote. The two other final answers, a data directory whose lock is held (or cannot be read) and data last kept by a newer version than the one now running, were being polled to the bitter end in just the same way, with every server to date, and are now treated likewise. A server that is merely still starting is waited for exactly as before. Direct mode, which already listened for the server's cries of distress in its log, gains the same wording for the occasions when the log says nothing. ([#5](https://github.com/foundry-9/quilltap-shell/issues/5))

- **The development fallback learns the new address**: With neither a cached server nor a `QUILLTAP_STANDALONE_DIR` to go on, the shell would look for a locally built server at `.next/standalone/server.js`, an address at which server 5.0 no longer resides; its build is staged at `dist/standalone/`. The shell now calls there first and at the old address second, for the benefit of any 4.x build still in residence. Downloaded servers were never affected. ([#4](https://github.com/foundry-9/quilltap-shell/issues/4))

- **The share menu's whereabouts are written down (macOS)**: The share menu has on occasion opened in the window's top-left corner instead of beneath the button that summoned it, and has so far declined to do so before witnesses. Each showing now records in `shell.log` the anchor the page sent, the point the shell chose, the zoom, the window's content bounds and whether it was full-screen, so that the next offence comes with evidence. Nothing about where the menu opens has been changed. ([#3](https://github.com/foundry-9/quilltap-shell/issues/3))

- **The health check gets a test bench of its own**: `npm test` now puts the health checker before a small server that gives each answer in turn (failed, still starting, healthy, locked, the two refusals and plain gibberish) and confirms which of them end the wait and what is said afterwards.

## 4.2.13

### Changes

- **The terminals are readmitted to the club (macOS)**: Anyone opening a terminal in a chat was met with "Failed to spawn terminal", and a log insisting that a perfectly present file could not be found. The truth was a matter of etiquette. The signed application admits only such native libraries as bear its own signature, and the server's `node-pty` arrived with papers it had written for itself, whereupon macOS closed the door in its face. The shell now carries a `node-pty` of its own, signed along with everything else in the house, and installs it in the server's folder before each start, as it has long done for `sharp`, the canvas and the SQLite driver. The doorman's standards have not been relaxed. Servers already downloaded are put right at their next start. Windows and Linux, having no such doorman, keep the copy the server brought with it. ([#2](https://github.com/foundry-9/quilltap-shell/issues/2))

- **The build checks that a terminal will open**: On macOS, `npm run electron:select-native` trims `node-pty` to the one platform wanted (sparing everyone some 58 MB of baggage, chiefly Windows debugging symbols) and opens a small terminal under Electron to be certain it can. The alignment guard now keeps the shell's `node-pty` in step with the version the server declares.

## 4.2.12

### Changes

- **The server gets rooms of its own**: The shell and the `quilltap` command-line tool had for some time been lodging their downloaded servers in the same cupboard (`…/Quilltap/standalone`), with a single label on the door, and each would sweep the cupboard bare before unpacking its own. When the two preferred different versions, every change of mind cost a full download, and a re-unpacking could pull the floorboards out from under a server that was running at the time. The command-line tool moved out in server 4.17 to `cli-standalone`; the shell now follows suit and keeps its servers in `shell-standalone`, one folder per version. A version is unpacked beside its fellows and moved into place only when complete, the folder of a running server is marked as occupied (by the server's own process number) and is never removed while so marked, and after each successful start the shell keeps the version just started and the two most recently started others, clearing out the rest along with any half-finished parcels left by departed processes. Switching back and forth between versions therefore no longer downloads anything twice. A forced fresh download of a version declines politely while a server is running from it.

- **The old cupboard is cleared away**: On first launch the shell removes the old shared `standalone` folder (moving it aside first, so that nobody catches it half-dismantled), and thereafter finds nothing there to remove. It does not lay a finger on the command-line tool's `cli-standalone`. Anyone still running a `quilltap` command-line tool older than server 4.17 should stop it before opening this version, since that tool still lives in the old cupboard. `npm run clean:server-cache` now empties `shell-standalone` (sparing any version a server is running from) and removes the old folder too.

- **The shell acquires a test bench**: `npm test` compiles the tests under `tests/` and runs them with Node's own test runner. The first of them put the new cache through its paces: versions side by side, switching without downloading, atomic installation, the occupied markers, pruning, the refused forced download, and the removal of the old folder.

## 4.2.11

### Changes

- **A fallen page is helped back up**: When the window's page crashed (as one did after nearly eight hours of honest labour, by all appearances from simple exhaustion of memory), the shell noted the fact under its breath and left the window standing there entirely white, its menus calling into an empty room, until one quit and started over. It now reloads the page at the very address it was on, the in-app route included, and says briefly that it has done so. Should the page fall over three times inside two minutes, the shell stops propping it up and shows a plain page explaining the situation, with a **Reload** button for when one is ready to try again. A page that merely stops answering is offered the choice of waiting or reloading. Text typed and not yet sent cannot be saved from a crashed page, alas, and the notice says as much.

- **The shell keeps a diary**: The main process's console, which had been talking to nobody, is now written to `shell.log` in the instance's `logs/` folder (rolled at 5 MB, five files kept), the early part of each launch included. This captures the reason Electron gives whenever the page dies (`oom`, `crashed`, `killed` and so on) and the page's own warnings and errors leading up to it, which is what anyone investigating such a crash will want first. In Remote and development modes, having no local instance to write in, it goes to the operating system's logs folder (`~/Library/Logs/Quilltap/` on macOS). The embedded server's log rotation and this one now share the same machinery.

## 4.2.10

### Changes

- **The release pipeline learns to say what ails it (macOS)**: Every macOS build since 4.1.8 has gone out ad-hoc signed and named `-unsigned`, and the workflow reported each one a success without so much as a cough. The certificate was never at fault; Apple's notary service had been declining every submission with a 403 because a developer agreement wanted signing, and the build, being of an accommodating disposition, fell back to the unsigned path and kept the matter to itself. A new script, `scripts/release/check-apple-signing.ts`, now puts the question directly, in a few seconds and without building anything: is the Developer ID certificate present, trusted and unexpired (with a warning when it has fewer than 45 days to run), and does the notary service accept the API key? Each refusal is reported with its cause (an agreement to accept, a key to replace, a certificate to renew) and the address at which to set it right, as an annotation on the run and a table in the job summary.

- **A weekly constitutional for the credentials**: The new **Signing Health** workflow runs that check every Monday and whenever asked (`gh workflow run signing-health.yml`), and it fails when the check does, so that the news arrives by the usual post rather than seven months later by accident. It is also the way to confirm a repair without cutting a release. The release workflow runs the same check before packaging, there in an advisory capacity only: a release still goes out unsigned rather than not at all, but it now raises a warning saying so.

- **The keychain password keeps to itself**: The release build's temporary keychain was created with a random password which was then exported to every later step and printed in the public log. The keychain is deleted at the end of the job, so nothing came of it, but nothing needed the password either, and it is no longer exported or printed.

## 4.2.9

### Changes

- **The canvas catches up with the household**: `@napi-rs/canvas` rises from 1.1.1 to 1.2.1. The server's npx manifest had already moved on to `^1.2.1`, and since the shell's copy is the one actually installed beneath every embedded server, the alignment guard had quite rightly been refusing to let any build leave the house until the two agreed. They now do. The new version brings `@font-face` descriptors for registered fonts, PNG compression options, and Skia `chrome/m158`.

- **sharp, freshly stropped**: `sharp` moves from 0.35.5 to 0.35.6, carrying libvips 8.18.8. The release is a tidy parcel of repairs: several memory leaks plugged (animated images, gain maps, ICC profiles on the error path), a guard against corruption when an ICC profile is retained, and the correct channel count reported for CMYK JPEGs. It still sits within the server's declared `^0.35.5`, and its `exports` map is unchanged, so the injection into the server's `node_modules` proceeds exactly as before.

- **Electron 45.5.0**: A minor release on the same Chromium line (now 156.0.8078.109), with a handful of renderer-crash and dialog fixes. Electron 45 no longer fetches its binary in an install script; it does so the first time anything asks for it, so the first `npm run electron:dev` after an install pauses briefly to collect the thing.

- **tar 8, admitted after a thorough frisking**: `tar` moves from 7.5.23 to 8.0.4, a wholesale rewrite of the library that unpacks every server release the shell downloads, and so it was not let past the door on its word alone. Both the 4.14.1 release and 4.15.0-dev.154 were unpacked with 7, with 8 and with the system's own bsdtar, and the three results agreed on every path, type, permission, size and SHA-256, the 688 names too long for a plain tar header included; 7 and 8 also restore the archive's timestamps on precisely the same entries. A truncated download and a corrupted one are each still refused with a zlib error, so the retry loop goes on doing its duty. Finally, a packaged build unpacked a release through its own `import('tar')` from inside `app.asar`, with the same result to the last byte. The shell's one call, `tar.x({ file, cwd })`, needed no change, and unpacking is roughly a third quicker. Version 8 carries no dependencies of its own, so `minipass`, `minizlib`, `chownr`, `yallist` and `@isaacs/fs-minipass` no longer travel in the app.

- **The packing list stops pretending**: `electron-builder.yml` named a set of `node_modules` folders under `files:` as though they decided what shipped. They never did: electron-builder packages every production dependency by itself and reads only the `!` exclusions from that list when it comes to `node_modules` (which is why `chownr` always shipped unlisted and `mkdirp` never shipped despite its listing). The entries are gone, replaced by a comment that says how things actually stand.

## 4.2.8

### Changes

- **The house learns to pass things along (macOS)**: One may now hand a picture or a manuscript directly to the operating system's share menu (AirDrop, Mail, Messages, Notes and the rest of that obliging company) rather than downloading the thing and carrying it across the room oneself. The preload offers `window.quilltap.share(payload)` on macOS alone, and its mere presence is how the page learns the service is to be had; on Windows and Linux the method is simply absent, and nobody is embarrassed. A payload may carry text, an http(s) link, up to ten files (each either an address on the app's own origin or bytes made in the page) and an anchor in CSS pixels. The shell fetches each address with the main window's own session, pours it straight onto the disk under `<temp>/quilltap-share/<uuid>/` beneath a properly laundered name (the payload's; failing that, the `Content-Disposition` header's; failing that, the last segment of the address, with an extension supplied from `Content-Type` when one is wanting), and opens the share menu at the anchor, scaled by the zoom factor, or at the mouse cursor when no anchor is given. Requests from anywhere but the main window, empty payloads, addresses on somebody else's origin and links that are not http(s) are shown the door. The temporary folder is swept at start and at quit, and parcels more than an hour old are cleared away before each new one is wrapped.

- **Share… on any picture in the house**: A right-click on an image on macOS now offers **Share…** after the editing actions. Pictures from the app's own origin are fetched and shared as files; a `data:` picture goes out as a PNG named `image.png`; a picture from elsewhere on the web goes as a link; and a `blob:` picture, being quite out of the shell's reach, gets no entry at all.

- **`NATIVE_SHARE` joins the list of accomplishments**: The flag is advertised in `QUILLTAP_SHELL_CAPABILITIES` on macOS only. Nothing on the server consults it to decide anything; it is there for the record, and for whoever must one day answer a support letter.

## 4.2.7

### Changes

- **The menu bar is handed the house plan instead of drawing its own**: The old **Navigate** menu was a list of eight rooms the shell had committed to memory, and every one of them was reached by knocking down the front door: a page load that unmounted the workspace, dropped every open tab's thoughts on the carpet, and cut a Salon reply off mid-sentence. The shell now asks the server for its navigation listing (`GET /api/v1/system/navigation`) once the main window is made, and builds a **Go** menu (the rail's top buttons, a separator, then its pinned ones) and one menu per group (**Conversations**, **Objects**, **Library**, **Studio** on today's servers) where Navigate used to stand, between Edit and View. Every label is the server's own, ellipses and all, and the shell hard-codes no item, so a new destination arrives without a shell release. The six familiar accelerators (Home, Projects, Files, Characters, Chats and Settings) are pinned to their items by id and no new ones are invented.

- **A menu click now rings the bell rather than kicking in the door**: The preload gains `window.quilltap.onNavigate(handler)`, which the page calls once its rail is mounted. A menu click then sends the item's id to the page, which does precisely what a rail click does, with no reload and no interrupted reply. Until a handler is registered (on the unlock screen, during startup, or under a server that predates the bridge), a destination falls back to loading its address and an action, such as **New Chat…**, politely does nothing. Clicks are never queued to go off a minute later, and a reload or cross-document navigation forgets the handler until the new page registers again.

- **Older servers keep the old furniture**: A server without the listing (anything before 4.14, which is common in Remote mode or with a pinned version), an unreadable answer, or a listing version the shell does not know all leave today's Navigate menu exactly where it was. The shell also now advertises `NATIVE_NAV_MENU` in `QUILLTAP_SHELL_CAPABILITIES`, so that a future server may know a menu bar is present to stand in for the rail.

### Dependencies

- **Electron is promoted four ranks at once, from 41 to 45**: The 41 line had passed out of support and was carrying a parcel of high-severity advisories (origins misattributed on permission prompts, SameSite cookies forgotten on link-opened windows, and other such lapses of etiquette) for which no 41 release would ever be issued. The shell now rides Electron 45.4.1, with Chromium 156 and Node.js 24.22.3, so the embedded server runs on Node 24 as well, which is what the server asks for in any case. The only casualty was the image-copying errand: Electron 44 recast the main-process `clipboard` after the W3C fashion and dismissed `writeImage`, so **Copy image** now hands the clipboard a PNG `ClipboardItem` and awaits its receipt (and reports failure, rather than success, when the image cannot be decoded at all). The SQLite driver, sharp and canvas are Node-API addons and loaded under the new Electron without so much as a cough. Electron 44 and later require macOS 13 or newer and 64-bit builds only; every target this shell builds already met that standard.

- **The SQLite driver catches up with the company it keeps**: `better-sqlite3-multiple-ciphers` moves from 13.0.3 to 13.2.0, bringing SQLite 3.54.1. The server had already asked for `^13.1.1`, and since the shell's copy is the one injected into the embedded server, the shell had been quietly handing it an older driver than it requested. The alignment guard approves, and the driver loads under Electron with its ciphers intact.

## 4.2.6

### Changes

- **The server learns to keep its door on the chain**: Until now the shell sent its embedded server out to listen on `0.0.0.0`, which is to say on every interface the machine possessed, so that any passer-by on the same café Wi-Fi could rap on port 5050 and be shown into the drawing room. Docker was no more discreet: its `-p 5050:5000` published the port on every host interface as well. Both modes now listen on `127.0.0.1` by default. The embedded server is started with `HOSTNAME=127.0.0.1`, and Docker publishes `127.0.0.1:5050:5000` (inside the container the server still listens on all of the container's interfaces, as it must; only the host side of the mapping decides who may call). Anyone who truly wishes to receive callers from elsewhere on the network may tick the new **Open to the network** checkbox on the chooser, which restores the old `0.0.0.0` arrangement for both modes on the next start. It is hidden in Remote mode, which has no listener of its own to open or shut. The setting is stored as `exposeToNetwork` and is off for everyone, including those upgrading, so anyone who had come to rely on reaching the shell's server from another machine will need to tick it once.

- **The health check stops guessing at which loopback is meant**: The shell's health poll now asks for `127.0.0.1` by name rather than `localhost`, so that it cannot wander off to `::1` and find nobody home now that the server listens on IPv4 loopback alone. The main window still loads `http://localhost:5050`, so the browser origin, and with it every saved cookie and stored preference, stays exactly where it was.

## 4.2.5

### Changes

- **The SQLite driver is sent for its thirteenth season, and it arrives with its own tailoring**: `better-sqlite3-multiple-ciphers` leaves 12.11.1 for 13.0.3, bringing SQLite 3.53.4 and SQLite3MultipleCiphers 2.4.0 along in its luggage. Version 13 is a Node-API addon with a binary for every supported platform already sewn into the npm tarball, so the shell no longer compiles it against Electron's headers at build time. The `node-gyp` step is gone, as is the Electron headers download, and with them the ordering hazard that produced the wrong-ABI releases of 4.1.5 through 4.1.11. That hazard is not merely guarded against now; it has been removed from the premises entirely.

- **The rebuild script retires, and a selector takes its place**: `scripts/rebuild-native-modules.ts` is now `scripts/select-native-modules.ts`, and `electron:rebuild-native` has become `electron:select-native`. The selector keeps the one prebuild the platform requires, discards the other seven along with the C sources, and so reduces what is carried and copied into the server cache on every boot from roughly 34 MB to roughly 3 MB. Its build-time probe under Electron still loads the driver, but now exercises the loader's platform detection and reports the cipher and SQLite version it finds. On Linux the prebuild asks for glibc 2.35 or newer (Ubuntu 22.04, Debian 12). This is no new floor, since the previous binary, compiled on Ubuntu 24.04, already needed more than that.

- **The shell now shouts when the driver goes missing from the cache**: After injection, if the driver binary is not physically present in the server cache, the log says so, as it already does for sharp and canvas. The lesson of 4.1.14 applies here too: a version that matches is not the same as a binary that arrived. Nothing gates on compatibility, either. A 4.2.4 shell under a 4.12 server and a 4.2.5 shell under an older server are both supported configurations, and databases written by either driver open cleanly in the other.

### Dependencies

- **The housekeeping is done, and the driver's luggage is left at the desk**: `@electron/rebuild` leaves devDependencies, having no further use in the house. `bindings` and `file-uri-to-path` no longer travel in the packaged files, as the driver no longer depends upon them. The driver's `allowScripts` entry, once a warm welcome for its compiler, is now a polite but unmistakable refusal: `"better-sqlite3-multiple-ciphers": false`, as the server's own manifest already says. v13 declares no install script, but because it still carries a `binding.gyp` in its luggage, npm assumes one (`node-gyp rebuild`) and, left unrefused, was found quietly running it during a clean `npm ci`. The run compiled nothing (the driver's gyp file stands down when a prebuild is present), but a build that summons `node-gyp` at all has missed the point of the exercise, and on Windows it would want a C++ toolchain merely to be told it was not needed. Future Electron bumps no longer wait upon the driver fork tracking V8 internals; Electron's N-API version is the only contract that remains.

## 4.2.4

### Changes

- **The quill is taught to stand behind its own name, as a good quill should**: On both the chooser and the loading screen, the quill had been keeping a timid half-inch from the word "Quilltap", like a guest unsure whether he had been introduced. It now tucks itself well in, its feather rising behind the "Q" and its nib peeping out below, with the lettering firmly in front. Neither party has been resized; they have merely been persuaded to stand closer.

- **The loading screen stops crying wolf on every knock at the door**: While the server dressed for dinner, the splash screen announced "Connection refused" beneath its progress bar on every poll, which, to the untrained eye, read rather like a death notice for a patient who was merely running late. The per-attempt error is now kept to itself until the shell truly gives up, at which point the last complaint appears in the failure message as "Last error: …" (in Docker and Direct modes as well as Remote). The counter, likewise, no longer reads "(attempt 1)" with the open-ended menace of a man counting his own heartbeats, but "(1/60)" — or whatever the ceiling happens to be — so that a long wait is seen for what it is: progress, not peril.

## 4.2.3

### Fixes

- **The PDF reader is at last furnished with the spectacles it was promised**: Since the server's 4.4.0, `pdfjs-dist` has looked to `@napi-rs/canvas` for its canvas and `DOMMatrix` machinery, and the standalone tarball — quite properly, the thing being platform-specific — packs only the gentleman's calling card and leaves his Skia binary at home, trusting whoever unpacks it to supply the right one. The shell, alas, was never told: it fetched sharp's binaries and better-sqlite3's, and left `@napi-rs/canvas` standing in the cache as a wrapper with nothing behind it. pdfjs, too well-bred to make a scene, swallowed the failed `require` and carried on short-sighted, and the server's newly in-house PDF text reader inherited the squint. The shell now carries `@napi-rs/canvas` as a dependency; `scripts/rebuild-native-modules.ts` selects its platform package (`darwin-*`, `win32-*-msvc`, `linux-*-gnu`) in the same single `npm install` that fetches sharp's, removing any for the wrong platform; and `linkNativeModules()` copies both wrapper and binary into the extracted server on every embedded boot. Having learned from the 4.1.14 affair that a version that matches is not the same as a binary that arrived, the shell also now warns in the log whenever no `.node` file for sharp or canvas is actually present in the cache after injection. A missing platform package for either module now fails the native rebuild outright rather than merely clearing its throat.

- **The alignment guard adds a third name to its roll**: `scripts/check-server-alignment.ts` now checks `@napi-rs/canvas` against the server's range as well. Because the server's root `package.json` acquires canvas only through `pdfjs-dist`'s optional dependencies, the guard reads that one range from `packages/quilltap/package.json` — the npx package's manifest, which names the native modules installed beside the tarball — and each guarded module now records which server manifest speaks for it.

## 4.2.2

### Fixes

- **The shell no longer stands forty seconds in the hall waiting on a butler who has nodded off**: Before starting the embedded server, the shell politely asks Docker to stop and remove any container that might be squatting on the port — a sensible precaution, save that it asked unconditionally, with a 30-second allowance for `docker stop` and a further 10 for `docker rm -f`. When Docker Desktop is installed and its socket present but the daemon behind it has gone glassy-eyed — accepting the knock, answering never — both calls sat out their full timeouts, and the splash screen read "Preparing to start server..." for a dependable forty seconds before any downloading or starting was attempted. `DockerManager` now first inquires, via `docker container inspect` with a five-second fuse, whether the container exists at all; if the answer is no, or no answer comes, the stop and remove are skipped entirely. The same courtesy applies when a data directory's container is deleted, and when Docker mode stops its container on quit.

## 4.2.1

### Fixes

- **The embedded server's diary is no longer permitted to grow without end**: `embedded-server.log`, into which the shell faithfully copies every line the embedded server utters on stdout and stderr, had been kept as a single ledger, appended to forever and pruned never — a volume that, left to a chatty server and a long uptime, would cheerfully swell to fill whatever shelf it was given. `appendServerLog()` in `embedded-manager.ts` now retires the ledger once it reaches 10 MB: the live file becomes `embedded-server.log.1`, its elders each step one number down the line, and `embedded-server.log.9` is shown out entirely, so no more than ten volumes — the live log plus nine archives, 100 MB at the outside — are ever kept on the premises. The running size is tallied in memory rather than by measuring the file on every line, so the bookkeeping costs next to nothing.

- **The native-module rebuild stops tripping over the guest list it was handed at the door**: `npm run` thoughtfully exports one's user-level npm configuration into the environment as `npm_config_*` variables, and among them, for anyone whose `~/.npmrc` keeps an `allow-scripts` list, rides `npm_config_allow_scripts`. The `npm install` that `scripts/rebuild-native-modules.ts` dispatches to fetch the platform's sharp binaries inherited that variable, mistook it for an `--allow-scripts` flag shouted from the command line, and — npm 11.18 having lately decided that project installs may consult only the project's own `allowScripts` — refused with `EALLOWSCRIPTS`, halting every local build before electron-builder was so much as rung for. The script now strips that one variable from the environment it hands its children, so the nested install takes its instructions from `package.json` as the new etiquette demands.

### Dependencies

- **A fresh pressing of the household staples**: `sharp` is brought up to 0.35.5 (still well within the server's `^0.35.4`, as the alignment guard is pleased to confirm) and `electron` to 41.10.7, the 41.x ceiling remaining firmly in place. `package.json` also acquires an `allowScripts` list — `electron`, `better-sqlite3-multiple-ciphers`, and `electron-winstaller`, each pinned to its exact version — so that npm 11.18's new insistence on a written guest list for install scripts is met by the project itself rather than by whatever a given developer happens to keep in `~/.npmrc`.

## 4.2.0

### Fixes

- **The departed valet is struck from the call sheet**: The same housecleaning that dismissed `stage-lima.ts` neglected to inform the release workflow, which went on ringing for it — `.github/workflows/release.yml` still carried a `Stage Lima binaries` step invoking a script no longer in the building. The macOS job accordingly expired twenty-eight seconds in on `ERR_MODULE_NOT_FOUND`, never reaching the native rebuild, the compile, or electron-builder; Windows and Linux, who had never been introduced to Lima, built without incident. The `create-release` job then declined the whole affair on the entirely reasonable grounds that no macOS installer had been produced, so 4.2.0 failed to make it out the door at all. The step is removed and the job's header comment no longer advertises a service macOS has ceased to offer.

### Features

- **The virtual machines are given a gold watch and shown to the door**: The VM runtime — Lima with Apple's Virtualization.framework on macOS, WSL2 on Windows, together with every steamer trunk the pair required — has been retired from service entirely. Gone are `lima-manager.ts`, `wsl-manager.ts`, the `IVMManager` interface that chaperoned them, the rootfs `download-manager.ts` that fetched their ~150 MB system images, the `stage-lima.ts` build step that smuggled `limactl` into the macOS bundle, the `lima/quilltap.yaml` template, the `wsl-init.sh` provisioning script, the legacy single-VM migration, the logrus-parsing apparatus that translated Lima's diary into splash-screen pleasantries, the "Erase VM" button, the per-directory VM size ledger, and the `com.apple.security.virtualization` entitlement the app no longer has any business requesting. Saved settings pointing at the departed mode are quietly re-seated at the Direct table on next launch. The Docker and Direct runtimes carry on precisely as before, unencumbered by the port-conflict pas de deux they used to dance with a VM that might be squatting on 5050.

- **A third chair at the runtime table: Remote**: In the VM button's place stands a new one — Remote — for the household that already keeps a Quilltap server running somewhere and merely wants a proper window on it. Select it and the data directory list and version selector bow out (a remote server keeps its own data and knows its own version), replaced by a single address field: give it a URL and port (`http://192.168.1.20:5050`, or bare `host:port` with `http://` cheerfully assumed — https is honored too), click Start, and the shell health-checks the address and opens the main window upon it. The shell spawns nothing, stops nothing, and updates nothing in this mode: quitting the app leaves the remote server exactly as it found it, which is the entire point. Auto-start works with a saved address just as it does with a saved directory, and the chooser minds its manners about it: with Remote selected, the Start button reads **Connect** and the checkbox reads "Auto-start with connection to last Quilltap endpoint," reverting to their customary wording the moment a local runtime is chosen. The button's portrait, `runtime-remote.webp`, hangs in its appointed frame.

## 4.1.15

### Fixes

- **The Docker backend stops keeping Greenwich hours**: Every other way the shell knows how to start a server — embedded, WSL2, Lima — has long taken care to hand the backend the host's own timezone, and every one of them did so while the Docker path stood quietly to one side, handing over nothing at all. A container inherits no clock from its host, so the server inside it dutifully assumed UTC: timestamps in the wrong hour, "today" and "yesterday" recall windows swinging over at the wrong midnight, autonomous-room budgets rolling over five or six hours early, and scheduled jobs firing at times nobody had asked for. `startContainer()` in `docker-manager.ts` now detects the host zone via `Intl` and passes it in, guarding the value as the server's own `start-quilltap-docker.ts` does — only `UTC` or a proper `Area/Location` name is forwarded, since an abbreviation such as `CDT` would be silently discarded by the container's ICU and land right back on UTC, which is precisely the affliction being cured. Better to pass nothing than to pass a lie. Both `QUILLTAP_TIMEZONE` (which governs timestamp formatting) and `TZ` (which governs Node's own system-local clock) are set to the same value: the server's entrypoint has mirrored one onto the other since August, but older images predate that courtesy, and setting the pair explicitly spares them the confusion.

## 4.1.14

### Fixes

- **sharp's new footman refuses to announce himself, so the shell stops asking**: The very same 4.1.13 bump that dressed `sharp` in its proper 0.35.3 vintage also, with the exquisite timing of a farce, rendered it invisible to the shell's own valet. `resolveModuleDir()` in `standalone-download-manager.ts` located each injected module by asking `require.resolve()` for its `package.json` — a perfectly civil enquiry that sharp entertained without complaint through 0.34.5, which carried no `exports` map at all. From 0.35.0 onward sharp keeps a strict `exports` map that lists only its entry points and pointedly omits `./package.json`, so the enquiry now returns not an address but `ERR_PACKAGE_PATH_NOT_EXPORTED` — whereupon the resolver's `catch` returned `null`, `copyModule()` shrugged at the `null` and returned early, and the `@img/*` loop, which hangs its entire existence on that same resolved path, never ran at all. The upshot: the embedded server was left wearing whatever `sharp` the standalone tarball had brought — the JavaScript without a single platform binary to its name — and greeted first launch with `Could not load the "sharp" module using the darwin-arm64 runtime`, followed immediately by `HTTP server closed`, which is the sound of a fatal initialization error being politely shown out the back while the front door reports everything perfectly in order. Resolution no longer consults the `exports` map: a new `findPackageDir()` walks the same candidate `node_modules` directories Node itself would search and takes the first that holds the package's `package.json`, falling back to resolving the entry point and climbing to its package root for layouts those candidates do not enumerate. `better-sqlite3` and `@img/colour` resolve exactly as before; `sharp`, `@img/sharp-darwin-arm64`, and `@img/sharp-libvips-darwin-arm64` — all three of which keep the same reticent `exports` map — now resolve where previously they returned `null`. Because `linkNativeModules()` runs on every embedded boot and not merely after a download, an existing broken cache heals itself the moment 4.1.14 launches; no cache-clearing incantation is required.

## 4.1.13

### Fixes

- **sharp now arrives in the same vintage the server ordered**: The shell, ever the officious valet, force-copies its own `sharp`, `better-sqlite3`, and `@img/*` packages over whatever the standalone server tarball brought with it (`standalone-download-manager.ts`, on every extraction, no exceptions entertained) — which means the versions in the shell's wardrobe are the versions the embedded server actually wears. The server has been dressed for `sharp ^0.35.3` for some time, yet the shell kept pressing its old 0.34.5 upon it — a substitution nobody noticed because sharp's N-API binaries load politely regardless, the way a guest will wear the borrowed jacket rather than make a scene. The old vintage also carried four high-severity libvips CVEs, so this was less a fashion crime than a matter for the constabulary. The shell now stocks `sharp ^0.35.3` to match, and — so this particular mix-up never slips past the door again — a new `scripts/check-server-alignment.ts` guard runs at the head of every platform build, comparing the shell's installed copies of each injected module against the ranges declared in the quilltap-server repo (located via `QUILLTAP_SERVER_DIR` or the sibling checkout; absent both, it tips its hat and stands aside rather than halting builds on machines without the server sources). A mismatch stops the presses with instructions; `npm audit` now reports a spotless zero.

### Maintenance

- **Dependency refresh, all within their appointed ranges**: `electron` 41.7.0 → 41.10.5, `electron-builder` 26.8.1 → 26.15.3 (the ad-hoc deep-resign hook from 4.1.10 verified still on speaking terms with it), `electron-updater` 6.8.3 → 6.8.9, `@electron/rebuild` 4.0.4 → 4.2.0 (the 4.1.12 ABI guard confirmed the rebuilt `better_sqlite3.node` still loads under Electron at `NODE_MODULE_VERSION 145`), `better-sqlite3-multiple-ciphers` 12.9.0 → 12.11.1, `tar` 7.5.15 → 7.5.22, `yauzl` 3.3.1 → 3.4.0. `semver` (with types) joins the devDependencies honestly, having previously loitered in the tree as sharp's transitive guest, since the new alignment guard imports it by name. Of particular note: `better-sqlite3-multiple-ciphers` 12.11.1 clears the 12.10.0 threshold that had barred the door to Electron 42+ (the V8 `ExternalPointerTypeTag` affair chronicled in 4.1.5), so an Electron 43 bump is now feasible and merely awaits its own verification pass.

## 4.1.12

### Fixes

- **better-sqlite3 stops turning up in the wrong evening wear**: Every Electron-41 release since 4.1.5 shipped a `better_sqlite3.node` compiled against the wrong Node ABI, so the embedded server greeted first launch not with a workspace but with "sqlite not accessible — cannot run migrations" and a terse note that the module wanted `NODE_MODULE_VERSION 145` while this one had dressed for `127`. The culprit was a matter of running order in `scripts/rebuild-native-modules.ts`: Step 1 dutifully recompiled better-sqlite3 against Electron's headers (the correct 145), whereupon Step 2 — installing sharp's platform binaries via `npm install --no-save --no-package-lock` — quietly re-resolved the entire dependency tree and reinstalled better-sqlite3 from its plain-Node prebuild (127), painting over the fresh coat before it had dried. Because `npmRebuild: false` keeps electron-builder from rebuilding anything itself, and nothing thought to check, the mismatched binary sailed into the `.dmg`, `.exe`, and `.AppImage` alike and out to every user. The script now installs sharp **first** and compiles better-sqlite3 **last**, so node-gyp always has the last word; and a new ABI guard loads the freshly built module under Electron in `ELECTRON_RUN_AS_NODE` mode before packaging, halting the build with an indignant flourish should a plain-Node prebuild ever again attempt to gatecrash an Electron soirée. Anyone on 4.1.11 or earlier need only install 4.1.12 — the shell recopies the corrected binary into its cache on the next launch.

## 4.1.11

### Fixes

- **The in-app terminal stops slamming the door on `posix_spawnp`**: node-pty, unlike its better-behaved native cousins, travels with two pieces of luggage — the `pty.node` addon and a separate `spawn-helper` executable — and its loader, presented with both `build/Release/` and `prebuilds/`, invariably reaches for `build/Release/` first. The standalone tarball duly ships `build/Release/pty.node` but not always a `spawn-helper` to keep it company, and `tar` extraction strips the exec bit off the `prebuilds/*/spawn-helper` copies on its way out the door — so the very moment the server tried to open a PTY it was rebuffed with `posix_spawnp failed`, the digital equivalent of a footman who has mislaid the key to the servants' entrance. A new `reconcileNodePtyHelper()` step in `standalone-download-manager.ts`, run on every embedded boot just after the native modules are linked, restores the exec bit on each shipped prebuild helper and, when `build/Release/pty.node` finds itself without a `spawn-helper`, copies the matching host-architecture prebuild into place and marks it executable. The helper is a plain binary with no Node linkage, so the prebuilt copy runs regardless of which ABI `pty.node` was compiled against; Windows, which uses ConPTY and keeps no such helper, is left entirely to its own devices. This is the launcher's half of a belt-and-suspenders arrangement with the server's own boot-time self-heal — either alone closes the bug, and both together close it twice for good measure.

## 4.1.10

### Fixes

- **Unsigned macOS builds, take two — now with feeling**: 4.1.9 set `mac.identity` to `-` and trusted electron-builder (via `@electron/osx-sign`) to ad-hoc sign every nested binary in the bundle. It dutifully reported `signing file=Quilltap.app … identityName=-`, and `codesign --verify --deep --strict` afterwards gave its blessing. Yet macOS 26.5 dyld still refused to map the Electron Framework, insisting with the patient repetition of a maître d' explaining the dress code that the outer process and the framework had "different Team IDs" — despite both reading `TeamIdentifier=not set`. Running `codesign --force --deep --sign -` manually on the installed bundle, however, produced a launchable app, which is the kind of empirical contradiction that drives one to the kind of long stiff drink the Roaring Twenties were named for. The fix is an `afterSign` hook (`electron/notarize.js`) that detects the unsigned-fallback path via `CSC_IDENTITY_AUTO_DISCOVERY=false` and runs that very `codesign --force --deep --sign -` over the bundle before electron-builder packages the `.dmg` and `.zip`. The signed Developer ID path is untouched; users on 4.1.9 can rescue the local install with the same incantation prefixed by `sudo` against `/Applications/Quilltap.app`.
- **Launcher auto-updater no longer prompts you to travel backwards in time**: `ShellUpdater.checkForUpdates` compared the latest version to the running one with strict string equality — `newVersion === APP_VERSION` — so a machine running 4.1.10 against a latest GitHub release of 4.1.9 sailed straight past the "already up to date" guard and was politely asked whether it would care to install the older one. The check now defers to a shared `compareVersions` helper (lifted out of `main.ts` into `electron/version-compare.ts` so the launcher and the server-version code consult the same oracle), and bails when the supposedly newer version is in fact equal or older. As a bonus, the update prompt no longer displays the GitHub release body as a wall of bare `<p>` and `<li>` tags: electron-updater renders the Markdown to HTML before handing it back, and the native message box does not render HTML, so a small `stripHtml` step now turns the tags into plain text with bullet points before the dialog ever sees them.

## 4.1.9

### Fixes

- **Unsigned macOS builds now leave the door open**: The unsigned fallback added in 4.1.6 produced a `Quilltap.app` whose outer Mach-O carried no Team ID at all while the bundled `Electron Framework.framework` retained its upstream signature — a mixed-pedigree arrangement that macOS 15 and 26 regard with the same dim view a country-house butler reserves for guests arriving in mismatched footwear. The kernel's dyld linker refused to map the framework with "non-platform have different Team IDs" and the app crashed at launch before the splash screen could so much as clear its throat. `scripts/release/build-electron.ts` now passes `-c.mac.identity=-` to electron-builder on the fallback path, instructing it to ad-hoc sign every nested binary so the entire bundle agrees, in chorus, that it has no Team ID whatsoever. Users running an existing 4.1.7 install can rescue the bundle locally with `sudo codesign --force --deep --sign - /Applications/Quilltap.app`; future unsigned releases will load without ceremony.

## 4.1.8

### Fixes

- **Windows release builds now actually run electron-builder**: `scripts/release/build-electron.ts` (introduced in 4.1.4 but never tagged on a Windows-eligible release until 4.1.7) invoked `spawnSync('npx', …)` without `shell: true`. On macOS and Linux `npx` is a real binary and Node found it; on Windows `npx` is the `npx.cmd` shim, and Node's `spawn` does not search for `.cmd`/`.bat` extensions unless a shell is involved. The call therefore returned ENOENT in roughly three milliseconds, the script reported `status ?? 1` without surfacing `result.error`, and the 4.1.7 release log read "Both signed and unsigned win builds failed" with no further explanation — a near-instantaneous double failure that was, in fact, electron-builder having never been so much as introduced. The spawn now sets `shell: true` on Win32 and logs `result.error` when present, so the next surprise spawn failure announces itself rather than performing a vanishing act.

## 4.1.7

### Features

- **Spellcheck bridge for the renderer**: Three new `window.quilltap` methods — `setDictionaryWords`, `setSpellCheckerLanguages`, `getSpellCheckerStatus` — let the Quilltap server feed character names and other invented vocabulary into Chromium's persistent dictionary. The shell tracks its own additions in `<userData>/quilltap-managed-dict.json` and applies diffs on each push, so renamed or deleted nouns actually leave the dictionary instead of accreting forever (user-added words via the context menu are unaffected). The main window gains a right-click context menu with spell suggestions, "Add to dictionary", standard cut/copy/paste/select-all on editable surfaces, copy on selections, and an "Inspect Element" item in dev builds. The shell advertises the new `SPELLCHECK_DICTIONARY` capability to the server via `QUILLTAP_SHELL_CAPABILITIES`; renderers without the bridge fall back cleanly to plain browser spellcheck with no dictionary feed.

## 4.1.6

### Features

- **Release workflow falls back to unsigned installers**: `scripts/release/build-electron.ts` now detects per-platform signing credentials (mac: `CSC_LINK` + `CSC_KEY_PASSWORD` + Apple API key vars; win: Azure Trusted Signing trio; linux: never signs). When credentials are present it attempts a signed build first; on failure it wipes `out/`, re-runs electron-builder with signing disabled, and renames the resulting `.dmg` / `.zip` / `.exe` files to insert `-unsigned` before the extension. `latest-mac.yml` / `latest.yml` are patched in place so the auto-updater feed references the renamed filenames. `create-github-release.ts` now treats all three platforms as required — the release fails with a clear list of missing platforms if any produced zero installers — and prepends a flavored notice to the release body whenever any `-unsigned` artifact is present, explaining how to coax macOS Gatekeeper and Windows SmartScreen past the velvet rope. The workflow's `create-release` gate is now `if: !cancelled()`, deferring sufficiency to the script; `continue-on-error: true` was removed from the Windows job now that Windows contributes to release viability the same as the other platforms.

## 4.1.5

### Features

- **"Change Settings…" escape hatch in the splash error pane**: The error state on the splash screen used to offer only Retry and Quit. Retry blindly reran `routeStartup(appSettings.lastDataDir)` with the same `serverVersion`, so a startup error like a `minServerVersion` mismatch became an infinite loop with Quit as the only out (or a 5-second window to click "Change data directory…" in the loading state on the next launch). A new middle button now routes back to the directory chooser via the existing `showDirectoryChooser` IPC, letting users pick a different server version, runtime, or instance without quitting.

### Maintenance

- **Electron 40 → 41.7.0**: Chromium 144 → 146, V8 ABI 143 → 145, Node runtime unchanged at 24.15.0. Native modules (`better-sqlite3-multiple-ciphers`, `sharp`) rebuilt against the new ABI. Electron 42 was attempted first but blocked by a V8 `ExternalPointerTypeTag` change that `better-sqlite3-multiple-ciphers@12.9.0` has not yet picked up (upstream `better-sqlite3` already shipped the fix in 12.10.0); revisit when the fork catches up.
- **TypeScript 5.7 → 6.0.3**: Major bump. `electron/tsconfig.json` migrated `module` and `moduleResolution` from `"commonjs"` / `"node"` to `"node16"` / `"node16"`, since the `"node"` resolver was deprecated in TypeScript 6 and is scheduled for removal in 7. Emit remains CommonJS (the package has no `"type": "module"`) and compiled output is shape-identical to the previous build.
- **cross-env 7.0.3 → 10.1.0**: The package went ESM-only in 10.x, but we only invoke it as a CLI binary in the `electron:dev` script, so module format is irrelevant. Its engine floor of Node ≥ 20 sits well below our `engines.node` requirement of `>=22`.
- **Other refreshed dependencies**: `better-sqlite3-multiple-ciphers` 12.8 → 12.9, `tar` 7.5.13 → 7.5.15, `yauzl` 3.2.1 → 3.3.1, `@electron/rebuild` 4.0.3 → 4.0.4.

## 4.1.4

### Features

- **Release workflow steps are now scripts**: Every meaningful step in `.github/workflows/release.yml` now delegates to a TypeScript script under `scripts/release/`, so the same logic that runs in CI can be invoked locally for troubleshooting. New scripts cover tag validation, macOS keychain bootstrap and teardown, Apple API key file management, electron-builder invocation per platform, prerelease/production detection, and `gh release create` assembly. Each script reads inputs from env vars and writes step outputs to `$GITHUB_ENV` / `$GITHUB_OUTPUT` when those are present, falling back to console output locally; `create-github-release.ts` additionally supports `--dry-run` and a configurable `ARTIFACTS_DIR` so the publish step can be rehearsed against a folder of downloaded artifacts.

## 4.1.3

### Fixes

- **Lima VM base image switched from Alpine to Debian 12**: The standalone tarball is built `FROM node:24-bookworm-slim` (glibc), but `lima/quilltap.yaml` was provisioning an Alpine 3.21 (musl) VM. The Node binary in the tarball would not exec — `start-stop-daemon` reported "No such file or directory" because `execve(2)` returns ENOENT when the ELF interpreter is missing, and Alpine has no `/lib/ld-linux-aarch64.so.1`. The yaml now uses Debian 12 nocloud images (arm64 + amd64), apt instead of apk, and a systemd unit at `/etc/systemd/system/quilltap.service` instead of the OpenRC `/etc/init.d/quilltap` script. Existing VMs created from the old yaml will need to be deleted (`limactl delete quilltap-*`) so the new template applies.

## 4.1.2

### Fixes

- **Correct ordering of numeric pre-release suffixes**: `compareVersions` previously compared pre-release suffixes with `localeCompare`, which sorts `dev.99` after `dev.100` because `'9' > '1'` lexicographically. This caused the `minServerVersion` check (and upgrade-available check) to misjudge adjacent dev builds. Suffixes are now split on `.` and compared per semver §11.4 — all-numeric segments numerically, alphanumeric lexicographically, numeric outranked by alphanumeric, shorter prefix losing to longer.

## 4.1.1

### Fixes

- **Increased server memory limit**: Raised `--max-old-space-size` from 2048 MB to 4096 MB across all launch modes (embedded, Lima, WSL2). The previous 2 GB cap was effectively V8's default and caused the server to OOM-crash within a minute of startup under normal use.

## 4.1.0

### Features

- **Server repository move support**: Updated the launcher's GitHub release source and documentation to use `foundry-9/quilltap-server` instead of the old `foundry-9/quilltap` repository. This keeps standalone server downloads and user-facing links pointed at the proper home after the repo migration.

## 4.0.17

### Features

- **Minimum server version enforcement**: The launcher now reads `minServerVersion` from each instance's `data/quilltap.dbkey` file. If the selected server version is older than the minimum, launch is blocked with a clear error message asking the user to choose a newer version. The minimum version (if any) is shown next to each instance name on the splash screen directory list, prefixed with "≥". Version comparison correctly treats pre-releases as older than their base release (e.g. `3.3.0-dev.25` < `3.3.0`).

## 4.0.16

### Fixes

- **Update check available during splash screen**: The launcher auto-update check previously only ran after the main window appeared, so users lingering on the splash screen (directory chooser) were never prompted about new versions. The check now also runs shortly after the splash screen appears. Additionally, a minimal application menu with **Help > Check for Updates…** is now set during the splash phase, so users can manually check for updates before launching a server.

### Features

- **Prerelease version filter**: Added a "Prerelease" checkbox next to the Server Version selector on the splash screen. When unchecked (the default), the "Latest Dev" option and all pre-release tagged versions are hidden from the dropdown. When checked, the checkbox and label turn bright red as a visual reminder, and the full version list (including dev builds) is shown. The setting persists across app restarts.

## 4.0.15

### Features

- **MRU instance ordering**: The instance list on the splash screen is now sorted by most-recently-used. Starting an instance moves it to the top of the list, so the instances you use most often are always within easy reach.

## 4.0.14

### Documentation

- **README rewrite**: Replaced the placeholder two-line README with comprehensive documentation covering the three runtime modes (Direct, Docker, VM), splash screen usage, data directories, server version selection, auto-update behavior, building from source, the release pipeline, and architecture notes.

### Fixes

- **Auto-update reliability**: The launcher update check now retries every 4 hours instead of running only once at startup. If the initial check fails due to a transient network error or the machine being offline, subsequent checks will still catch available updates.
- **No duplicate draft releases**: Added `--publish never` to all electron-builder invocations in the release workflow so electron-builder no longer auto-creates draft releases with `v`-prefixed tags alongside the real published releases.

### Features

- **Help menu with "Check for Updates..."**: Added a Help menu to the application menu bar. The "Check for Updates…" item lets users manually trigger an update check at any time, bypassing the "declined version" memory and always showing feedback — either the update prompt, a "you're up to date" confirmation, or an error message.

## 4.0.13

### Fixes

- **Upgrade banner not clickable**: The server version upgrade banner on the splash screen was missing `-webkit-app-region: no-drag`, so clicks on the "Update" and "Not now" buttons were swallowed by the frameless window drag handler instead of reaching the button event listeners.
- **Splash window too short for upgrade banner**: Increased splash window height from 720px to 770px to accommodate the server version upgrade banner without clipping content.

## 4.0.12

### Fixes

- **Linux release build failure**: Added missing `GH_TOKEN` environment variable to the Linux electron-builder step in the GitHub Actions release workflow. The macOS and Windows builds already had it, but the Linux build would fail because electron-builder v26 auto-publishes when it detects a git tag and requires the token.

## 4.0.11

### Features

- **Launcher auto-update**: The Quilltap Launcher now checks GitHub Releases for newer versions after the main window loads. When an update is available, a native dialog prompts the user to download and restart. Declined versions are remembered so the prompt does not reappear until a newer release is published. The update downloads with a progress indicator, gracefully stops the running server, then installs and relaunches.
- **macOS zip target**: Added a zip build target alongside the existing DMG for macOS. The zip is used by electron-updater for in-place updates; the DMG remains available for fresh installations.
- **Update metadata in releases**: The GitHub Actions release workflow now uploads `latest-mac.yml`, `latest.yml`, and `latest-linux.yml` metadata files alongside installers, enabling electron-updater to discover available versions.

## 4.0.10

### Fixes

- **Application menu name**: Set `app.name` to "Quilltap" explicitly so the macOS application menu and About dialog show the correct name instead of "quilltap-shell" (the npm package name).

## 4.0.9

### Features

- **Server version upgrade prompt**: When the user has pinned a specific server version and a newer release is available, the splash screen now shows a banner offering to upgrade. Stable users are only offered newer stable releases; dev users are offered the newest version across both channels. Declining suppresses the prompt for that version, but a newer release will prompt again.

## 4.0.8

### Features

- **Copy image to clipboard**: Added `copyImageToClipboard(dataUrl)` to the shell bridge API. The server can now copy generated images to the system clipboard via `window.quilltap.copyImageToClipboard()`. Backed by a new `app:copy-image-to-clipboard` IPC handler using Electron's `nativeImage` and `clipboard` modules.

## 4.0.7

### Fixes

- **Lima codesign no longer blocks staging**: The `stage-lima.ts` codesign step is now best-effort. If the signing identity is listed in the keychain but `codesign` still fails (e.g. due to keychain ACL issues on CI runners), the script warns and continues instead of aborting. Diagnostic output now shows available identities on mismatch.

## 4.0.6

### Fixes

- **Linux .deb build failure**: Added author email to `package.json` so `electron-builder` can populate the required maintainer field for Debian packages.
- **Lima codesign shell escaping**: Replaced `execSync` with `execFileSync` for the `codesign` call in `stage-lima.ts` so that parentheses in the signing identity (e.g. Developer ID team IDs) are not misinterpreted by `/bin/sh`.

## 4.0.5

### Features

- **Release tagging script**: Added `scripts/tag-release.sh` which reads the version from `package.json`, creates an annotated git tag, and pushes it to origin. Includes safety checks for existing tags and dirty working trees.

## 4.0.4

### Features

- **Release workflow**: Added GitHub Actions workflow that builds and signs the Electron shell for macOS (code signing + Apple notarization), Windows (Azure Trusted Signing), and Linux on semver tag push. Creates a GitHub Release with DMG, NSIS installer, AppImage, and deb artifacts.

## 4.0.3

### Features

- **Shell identity env vars**: The shell now passes `QUILLTAP_SHELL` (version string) and `QUILLTAP_SHELL_CAPABILITIES` (comma-delimited capability flags) to the server in all launch modes — embedded, Docker (`-e`), Lima (template placeholders), and WSL2 (inherited env). The canonical capabilities value lives in `SHELL_CAPABILITIES` in `electron/constants.ts`. Capabilities are empty for now, awaiting future flags like `OPENS_FS_PATH` and `DOWNLOADS_FILE`.

## 4.0.2

### Fixes

- **Lima binary bundling**: Restored the `stage-lima.ts` build script that downloads Lima binaries from GitHub Releases and stages them into the Electron app bundle. Without this, packaged builds had no `limactl` binary and Lima mode could not start. Added `electron:stage-lima` npm script and wired it into the macOS build pipeline. The `electron-builder.yml` now includes the staged binaries directory as an `extraResources` entry alongside the existing Lima template YAML.

## 4.0.1

### Features

- **Version selector for all runtime modes**: The server version dropdown now appears for Docker and VM (Lima/WSL2) modes, not just embedded/direct mode. Each mode filters available versions by the assets that exist for it (standalone tarballs for embedded, rootfs tarballs for VM, all tagged releases for Docker). Switching runtime modes refreshes the version list automatically.
- **Docker version selection**: Docker mode now pulls the user-selected version tag from `foundry9/quilltap` instead of being locked to the Electron app version. Falls back to the app version if offline.
- **VM version selection**: VM mode now downloads the rootfs tarball for the user-selected version instead of being locked to the app version. Falls back to the app version if offline.

### Fixes

- **Native module copy from asar**: Replaced `fs.cpSync` with a recursive read/write copy that works when source modules are inside Electron's asar archive, fixing packaged builds failing to copy `sharp` and other JS modules into the standalone server directory.
- **Force-overwrite native modules**: Native modules (`better-sqlite3`, `sharp`, `@img/*`) are now always overwritten regardless of version match, since the tarball ships Node.js ABI binaries that must be replaced with Electron ABI binaries.
- **Copy all `@img` packages**: The `@img` copy filter no longer skips non-platform packages like `@img/colour`, which is a required dependency of `sharp`.
- **Asar path resolution**: `resolveModuleDir` now prefers `app.asar.unpacked` when available (for native binaries) and falls back to the asar path (for pure-JS modules), instead of blindly rewriting all paths to unpacked.
- **Embedded server logging**: Server stdout/stderr is now written to `embedded-server.log` in the data directory's logs folder, making it possible to diagnose server errors when not running from a terminal.
- **Renderer error forwarding**: Console warnings/errors, resource load failures, and renderer process crashes are forwarded from the renderer to the main process for diagnostics.

## 4.0.0

### Features

- **Server version selector**: Dropdown in the splash screen directory chooser (visible in Direct/embedded mode) lets you choose which Quilltap server version to run — Latest Release, Latest Dev, or a specific tag. Fetched from GitHub Releases API, filtered to versions >= 3.2.0.
- **Build script for native modules**: `scripts/rebuild-native-modules.ts` rebuilds better-sqlite3 and installs platform-specific sharp binaries against Electron's Node ABI at build time, so no local Node.js is needed at runtime.
- **Server cache cleanup**: `npm run clean:server-cache` removes the downloaded standalone server cache.

### Fixes

- **Native module ABI mismatch**: Native modules are now rebuilt against Electron's headers during the build process, fixing the `NODE_MODULE_VERSION` mismatch that prevented the embedded server from starting.
- **Native module copy (not symlink)**: Copies native modules from `app.asar.unpacked` into the standalone directory instead of symlinking, fixing transitive dependency resolution issues (`bindings`, `file-uri-to-path`).
- **Broken symlink cleanup**: Uses `lstatSync` instead of `existsSync` to detect and remove stale/broken symlinks before re-linking.
- **Fatal error detection**: The embedded startup sequence now detects fatal server errors (version guard blocks, migration failures, module-not-found) from structured JSON log output and aborts the health check loop immediately instead of polling for 2 minutes.
- **Health checker abort**: `waitForHealthy()` accepts a `shouldAbort` callback to exit early when the server is known to be in an unrecoverable state.
- **Error screen usability**: Error container is no longer draggable (`-webkit-app-region: no-drag`) and error text is selectable/copyable (`user-select: text`).

### Build Changes

- All `electron:build:*` scripts now run `electron:rebuild-native` before packaging.
- `electron-builder.yml` updated to include `bindings` and `file-uri-to-path` in the packaged app, and corrected the `better-sqlite3` alias directory name.
- Added `@electron/rebuild` as a dev dependency.
- Version bumped to 4.0.0.
