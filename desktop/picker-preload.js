// Bridge for the screen-share picker window only.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('openhuddlePicker', {
  sources: () => ipcRenderer.invoke('picker:sources'),
  choose: (id, withAudio) => ipcRenderer.invoke('picker:choose', id == null ? null : String(id), !!withAudio),
  platform: process.platform,
});
