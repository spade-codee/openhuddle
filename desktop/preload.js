// Exposes one narrow function, and only to the app's own local settings page (file://).
// Meeting pages loaded from your server get nothing extra.
const { contextBridge, ipcRenderer } = require('electron');

if (window.location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('openhuddleDesktop', {
    setServer: (url) => ipcRenderer.invoke('openhuddle:set-server', String(url)),
  });
}
