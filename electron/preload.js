/* Exposes a small, safe API to the page: list printers and print directly. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopApp', {
  isDesktop: true,
  getPrinters: () => ipcRenderer.invoke('printers:list'),
  print: (opts) => ipcRenderer.invoke('print', opts || {})
});
