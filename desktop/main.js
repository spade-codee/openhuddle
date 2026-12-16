// OpenHuddle desktop: a secure Electron shell around your OpenHuddle server.
// The meeting UI is served by the server, so updating the server updates every desktop app.
//
// Extras over a browser:
// - openhuddle://join/<room>?server=<origin>&pwd=<passcode> links open meetings directly
// - a screen/window picker with live thumbnails for screen sharing
// - camera/mic/screen permissions limited to your server
const { app, BrowserWindow, Menu, desktopCapturer, dialog, ipcMain, session, shell, systemPreferences } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_URL = process.env.OPENHUDDLE_URL || 'http://localhost:3000';
const { PROTOCOL, normalizeUrl, parseDeepLink } = require('./links');
const i18n = require('./i18n');

// The app's own windows, dialogs and menu follow the system language.
const lang = () => i18n.pick(typeof app.getPreferredSystemLanguages === 'function' ? app.getPreferredSystemLanguages() : [app.getLocale()]);
const tr = (key, vars) => i18n.t(lang(), key, vars);
/** The strings a local page needs, passed in its URL (the pages' CSP allows no external scripts). */
const pageStrings = (prefix) =>
  JSON.stringify(Object.fromEntries(Object.keys(i18n.STRINGS.en).filter((k) => k.startsWith(prefix)).map((k) => [k.slice(prefix.length), tr(k)])));

// Auto-updates from GitHub Releases (installed builds only; never in dev).
let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  /* not bundled, e.g. running from source without deps */
}

function checkForUpdates(manual = false) {
  if (!autoUpdater || !app.isPackaged) {
    if (manual) dialog.showMessageBox(win, { message: tr('main.updatesInstalledOnly') });
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater
    .checkForUpdatesAndNotify()
    .then((r) => {
      if (manual && !r?.updateInfo?.version) dialog.showMessageBox(win, { message: tr('main.upToDate') });
    })
    .catch((err) => {
      if (manual) dialog.showMessageBox(win, { type: 'warning', message: tr('main.updateFailed'), detail: String(err?.message || err) });
    });
}
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}
function writeSettings(s) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}
function serverUrl() {
  return readSettings().serverUrl || DEFAULT_URL;
}


let win;
let pendingLink = null; // a link that arrived before the window was ready

function showSettings(reason) {
  win.loadFile(path.join(__dirname, 'settings.html'), {
    query: { current: serverUrl(), reason: reason || '', lang: lang(), t: pageStrings('settings.') },
  });
}

async function openServer(pathAndQuery = '') {
  try {
    await win.loadURL(serverUrl() + pathAndQuery);
  } catch {
    showSettings(tr('main.couldNotReach', { server: serverUrl() }));
  }
}

async function handleDeepLink(raw) {
  const link = parseDeepLink(raw);
  if (!link) return;
  if (!win) {
    pendingLink = raw;
    return;
  }
  if (win.isMinimized()) win.restore();
  win.focus();
  // A link from a different server: ask before switching, never switch silently.
  if (link.server && link.server !== serverUrl()) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: [tr('main.switchServer'), tr('main.cancel')],
      defaultId: 0,
      cancelId: 1,
      message: tr('main.meetingOn', { server: link.server }),
      detail: tr('main.switchDetail', { current: serverUrl(), server: link.server }),
    });
    if (response !== 0) return;
    writeSettings({ ...readSettings(), serverUrl: link.server });
  }
  await openServer(`/${link.room}${link.pwd ? `?pwd=${encodeURIComponent(link.pwd)}` : ''}${link.key ? `#key=${link.key}` : ''}`);
}

// ---- screen/window picker ----
let picker = null; // { window, sources: Map<id, DesktopCapturerSource>, resolve }

function pickSource(sources) {
  if (picker) {
    picker.window.focus();
    return Promise.resolve(null); // one picker at a time
  }
  return new Promise((resolve) => {
    const pw = new BrowserWindow({
      parent: win,
      modal: true,
      width: 760,
      height: 560,
      resizable: true,
      minimizable: false,
      maximizable: false,
      title: tr('picker.title'),
      backgroundColor: '#0f1115',
      webPreferences: { preload: path.join(__dirname, 'picker-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    pw.setMenu(null);
    picker = { window: pw, sources: new Map(sources.map((s) => [s.id, s])), resolve };
    pw.on('closed', () => {
      if (picker?.window === pw) {
        picker.resolve(null);
        picker = null;
      }
    });
    pw.loadFile(path.join(__dirname, 'picker.html'), { query: { lang: lang(), t: pageStrings('picker.') } });
  });
}

const fromPicker = (e) => picker && e.sender === picker.window.webContents;

ipcMain.handle('picker:sources', (e) => {
  if (!fromPicker(e)) return [];
  return [...picker.sources.values()].map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.id.startsWith('screen:') ? 'screen' : 'window',
    thumbnail: s.thumbnail?.isEmpty() ? null : s.thumbnail.toDataURL(),
    icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
  }));
});

ipcMain.handle('picker:choose', (e, id, withAudio) => {
  if (!fromPicker(e)) return;
  const source = typeof id === 'string' ? picker.sources.get(id) : null;
  const { resolve, window } = picker;
  picker = null;
  resolve(source ? { source, withAudio: !!withAudio } : null);
  window.close();
});


function createWindow(initialLink) {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 500,
    backgroundColor: '#0f1115',
    title: 'OpenHuddle',
    icon: path.join(__dirname, 'build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Only the configured server may use camera/mic; everything else is denied.
  const trusted = (url) => {
    try {
      return new URL(url).origin === new URL(serverUrl()).origin;
    } catch {
      return false;
    }
  };
  const allowed = new Set(['media', 'display-capture', 'clipboard-sanitized-write', 'speaker-selection', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    cb(allowed.has(permission) && trusted(wc.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => {
    return allowed.has(permission) && trusted(origin || wc?.getURL() || '');
  });

  // Screen sharing. macOS 15+ shows the native system picker; elsewhere our own picker.
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      if (!trusted(request.frame?.url || '')) return callback({});
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen', 'window'],
          thumbnailSize: { width: 320, height: 200 },
          fetchWindowIcons: true,
        });
        // Don't offer our own windows (sharing them causes a hall-of-mirrors).
        const ours = new Set(BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()));
        const choice = await pickSource(sources.filter((s) => !ours.has(s.id)));
        if (!choice) return callback({});
        // System audio capture is only available on Windows.
        const audio = choice.withAudio && process.platform === 'win32' ? { audio: 'loopback' } : {};
        callback({ video: choice.source, ...audio });
      } catch {
        callback({});
      }
    },
    { useSystemPicker: true },
  );

  // Links to other sites open in the normal browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:') || trusted(url)) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  if (initialLink) {
    pendingLink = null;
    handleDeepLink(initialLink);
  } else {
    openServer();
  }
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: tr('menu.file'),
      submenu: [
        { label: tr('menu.home'), accelerator: 'CmdOrCtrl+Shift+H', click: () => openServer() },
        { label: tr('menu.changeServer'), click: () => showSettings('') },
        { label: tr('menu.checkUpdates'), click: () => checkForUpdates(true) },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: tr('menu.view'),
      submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'toggleDevTools' }],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('openhuddle:set-server', async (e, raw) => {
  // Only the bundled settings page may change the server.
  if (!e.senderFrame || !e.senderFrame.url.startsWith('file:')) return { ok: false, error: tr('settings.notAllowed') };
  const url = normalizeUrl(raw);
  if (!url) return { ok: false, error: tr('settings.invalidUrl') };
  writeSettings({ ...readSettings(), serverUrl: url });
  await openServer();
  return { ok: true };
});

// Register openhuddle:// links (dev runs need the script path passed along).
if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient(PROTOCOL);
}
const linkFromArgv = (argv) => argv.find((a) => typeof a === 'string' && a.startsWith(`${PROTOCOL}://`));

// macOS delivers links through open-url (possibly before ready).
app.on('open-url', (e, url) => {
  e.preventDefault();
  handleDeepLink(url);
});

// Lets the web app know it's running inside the desktop app.
app.userAgentFallback = `${app.userAgentFallback} OpenHuddleDesktop/${app.getVersion()}`;

// One window only; a second launch focuses the existing one (Windows/Linux links arrive here).
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const link = linkFromArgv(argv);
    if (link) return handleDeepLink(link);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    if (process.platform === 'darwin') {
      // Triggers the macOS camera/mic prompts up front.
      await systemPreferences.askForMediaAccess('microphone').catch(() => {});
      await systemPreferences.askForMediaAccess('camera').catch(() => {});
    }
    buildMenu();
    pendingLink = pendingLink || linkFromArgv(process.argv) || null;
    createWindow(pendingLink);
    // Quietly check a few seconds after launch; installs on quit.
    setTimeout(() => checkForUpdates(false), 5000);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
