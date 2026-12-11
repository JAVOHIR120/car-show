// The game as a Windows program: the built site (desktop/app, copied from dist/ by prepare.mjs) in
// an Electron window. Files are served from an app:// address, not file://, so the game's fetch()
// of its models, sounds and data works as it does on the web.
const { app, BrowserWindow, Menu, ipcMain, net, protocol, shell } = require('electron');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const lan = require('./lan.cjs');

// Laptops with two graphics chips: always the fast one. Chromium is asked for it, and Windows is
// told too, in its own per-program setting (Settings > Display > Graphics: "High performance"),
// which it reads when the graphics process opens the card. The portable .exe runs a copy unpacked
// in the temp folder, so both that copy and the .exe the player started are written. Per user,
// no administrator rights; done before anything opens the card.
app.commandLine.appendSwitch('force_high_performance_gpu');
if (process.platform === 'win32') {
  const exes = [process.execPath, process.env.PORTABLE_EXECUTABLE_FILE].filter(Boolean);
  for (const exe of new Set(exes)) {
    spawnSync('reg', ['add', 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences', '/v', exe, '/t', 'REG_SZ', '/d', 'GpuPreference=2;', '/f'], { windowsHide: true, timeout: 3000 });
  }
}
// a card on the driver's blocklist would otherwise be left for software drawing
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// the game keeps its pace when the window is behind another one
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const ROOT = path.join(__dirname, 'app');

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1024,
    minHeight: 600,
    show: false,
    backgroundColor: '#000000',
    title: 'Car Show',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.cjs') },
  });
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  // The game's processes (this one, the page's and the graphics process) a step above normal, so
  // a job in the background (a render, a download) does not take the processor from a race.
  // Above normal, not high: the rest of the computer still answers.
  const raise = () => {
    for (const m of app.getAppMetrics()) {
      try {
        os.setPriority(m.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
      } catch {
        /* a process that has just ended */
      }
    }
  };
  win.webContents.once('did-finish-load', raise);
  app.on('child-process-gone', () => setTimeout(raise, 2000));
  setTimeout(raise, 15000);
  win.loadURL('app://game/index.html'); // the intro, then the menus
  // F11: full screen and back (Esc stays the game's: it pauses the race)
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });
  // links out of the game open in the real browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('app://')) {
      event.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // a room on this network: the switchboard and the beacon (lan.cjs)
  lan.install(ipcMain, app);
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const file = path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
    // nothing outside the game's own folder
    if (!file.startsWith(ROOT + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
});

app.on('window-all-closed', () => app.quit());
