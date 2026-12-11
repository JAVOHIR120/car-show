// A plain full-screen window on the dev server, for captures and measurements over the DevTools
// protocol (the dev build exposes window.__show). 1536 x 864 at the laptop's 125 % is 1920 x 1080
// pixels, the size the game runs at; never throttled when another window covers it.
//   electron tools/test/devwin --remote-debugging-port=9334   (DEVWIN_URL picks the page)
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
// the program's network play on one network, as the game's .exe has it
const DESKTOP = path.join(__dirname, '../../../desktop');
require(path.join(DESKTOP, 'lan.cjs')).install(ipcMain, app);
// DEVWIN_PROFILE: a profile of its own (two games at once would share one and fight over it)
if (process.env.DEVWIN_PROFILE) app.setPath('userData', process.env.DEVWIN_PROFILE);
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.whenReady().then(() => {
  // DEVWIN_SIZE=960x540: a small window (two games side by side for network tests)
  const size = /^(\d+)x(\d+)$/.exec(process.env.DEVWIN_SIZE ?? '');
  const w = new BrowserWindow({
    fullscreen: !size,
    ...(size ? { width: Number(size[1]), height: Number(size[2]), x: Number(process.env.DEVWIN_X ?? 0), y: 0 } : {}),
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    webPreferences: { backgroundThrottling: false, preload: path.join(DESKTOP, 'preload.cjs') },
  });
  w.loadURL(process.env.DEVWIN_URL || 'http://localhost:5173/?race=port');
  w.focus();
});
app.on('window-all-closed', () => app.quit());
