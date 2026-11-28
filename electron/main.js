/*
 * Desktop shell (Electron). Opens the billing app in its own window and adds
 * direct printing to a chosen printer.
 */
const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('path');

const APP_NAME = 'FastFood POS';
let win = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 640,
    title: APP_NAME,
    backgroundColor: '#e9edf1',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  win.loadFile(path.join(__dirname, '..', 'index.html'));
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.on('closed', () => { win = null; });

  // Never navigate away from the app; open web links in the normal browser.
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); shell.openExternal(url); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function buildMenu() {
  const go = (hash) => () => win && win.webContents.executeJavaScript(`location.hash = '#${hash}'`);
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'Billing', accelerator: 'CmdOrCtrl+1', click: go('billing') },
        { label: 'Orders', accelerator: 'CmdOrCtrl+2', click: go('orders') },
        { label: 'Products', accelerator: 'CmdOrCtrl+3', click: go('products') },
        { label: 'Expenses', accelerator: 'CmdOrCtrl+4', click: go('expenses') },
        { label: 'Reports', accelerator: 'CmdOrCtrl+5', click: go('reports') },
        { label: 'Settings', accelerator: 'CmdOrCtrl+6', click: go('settings') },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Developer tools' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About ' + APP_NAME,
          click: () => dialog.showMessageBox(win, {
            type: 'info',
            title: 'About',
            message: APP_NAME,
            detail: 'Version ' + app.getVersion() + '\nBilling software for fast food and farsan shops.\nData is stored on this computer: ' + app.getPath('userData')
          })
        }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('printers:list', async (event) => {
  const list = await event.sender.getPrintersAsync();
  return list.map((p) => ({ name: p.name, displayName: p.displayName, isDefault: !!p.isDefault }));
});

ipcMain.handle('print', (event, opts) => new Promise((resolve) => {
  const options = { silent: true, printBackground: false, margins: { marginType: 'none' } };
  if (opts && opts.deviceName) options.deviceName = String(opts.deviceName);
  event.sender.print(options, (ok, error) => resolve({ ok, error: ok ? '' : String(error || '') }));
}));

app.setAppUserModelId('com.fastfoodpos.app');
app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
