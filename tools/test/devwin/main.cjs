// A plain full-screen window on the dev server, for captures and measurements over the DevTools
// protocol (the dev build exposes window.__show). 1536 x 864 at the laptop's 125 % is 1920 x 1080
// pixels, the size the game runs at; never throttled when another window covers it.
//   electron tools/test/devwin --remote-debugging-port=9334   (DEVWIN_URL picks the page)
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.whenReady().then(() => {
  const w = new BrowserWindow({
    fullscreen: true,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    webPreferences: { backgroundThrottling: false },
  });
  w.loadURL(process.env.DEVWIN_URL || 'http://localhost:5173/?race=port');
  w.focus();
});
app.on('window-all-closed', () => app.quit());
