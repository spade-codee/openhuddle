// OpenHuddle desktop: a secure Electron shell around your OpenHuddle server.
// The meeting UI is served by the server, so updating the server updates every desktop app.
const { app, BrowserWindow, Menu, desktopCapturer, ipcMain, session, shell, systemPreferences } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_URL = process.env.OPENHUDDLE_URL || 'http://localhost:3000';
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
function normalizeUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = (/^(localhost|127\.|\[::1\])/.test(s) ? 'http://' : 'https://') + s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

let win;

function showSettings(reason) {
  win.loadFile(path.join(__dirname, 'settings.html'), {
    query: { current: serverUrl(), reason: reason || '' },
  });
}

async function openServer() {
  try {
    await win.loadURL(serverUrl());
  } catch {
    showSettings(`Couldn't reach ${serverUrl()}.`);
  }
}

function createWindow() {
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

  // Screen sharing. macOS 15+ shows the native system picker; elsewhere we share the main screen.
  // (A custom in-app window picker is a good follow-up.)
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      if (!trusted(request.frame?.url || '')) return callback({});
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        if (!sources.length) return callback({});
        callback({ video: sources[0], ...(process.platform === 'win32' ? { audio: 'loopback' } : {}) });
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

  openServer();
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Home', accelerator: 'CmdOrCtrl+Shift+H', click: () => openServer() },
        { label: 'Change Server…', click: () => showSettings('') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'toggleDevTools' }],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('openhuddle:set-server', async (e, raw) => {
  // Only the bundled settings page may change the server.
  if (!e.senderFrame || !e.senderFrame.url.startsWith('file:')) return { ok: false, error: 'Not allowed.' };
  const url = normalizeUrl(raw);
  if (!url) return { ok: false, error: 'That doesn’t look like a valid web address.' };
  writeSettings({ ...readSettings(), serverUrl: url });
  await openServer();
  return { ok: true };
});

// One window only; a second launch focuses the existing one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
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
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
