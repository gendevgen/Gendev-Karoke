const { app, BrowserWindow, shell } = require('electron');
const path = require('path');

const isDebug = process.env.GENDEV_DEBUG === 'true' || !app.isPackaged;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 880,
    minHeight: 600,
    backgroundColor: '#0B0D12',
    title: `Gendev Karaoke v${app.getVersion()}`,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      devTools: isDebug,
    },
  });

  // Load built Vite bundle cleanly with relative paths
  const indexPath = path.join(__dirname, '..', 'dist', 'index.html');
  win.loadFile(indexPath);

  if (isDebug) {
    win.webContents.openDevTools({ mode: 'detach' });
  }

  // Open external links in OS browser instead of spawning Electron popups
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
