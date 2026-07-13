const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  transcribeChunk: (arrayBuffer) => ipcRenderer.invoke('transcribe-chunk', arrayBuffer),
  translate: (text) => ipcRenderer.invoke('translate-text', text),
  onClickThroughChanged: (callback) =>
    ipcRenderer.on('click-through-changed', (_event, value) => callback(value)),
  onPythonError: (callback) =>
    ipcRenderer.on('python-error', (_event, message) => callback(message)),
});
