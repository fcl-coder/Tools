const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('captureAPI', {
  onInitCapture: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on('init-capture', handler);
    return () => ipcRenderer.removeListener('init-capture', handler);
  },
  submitCrop: (dataUrl) => ipcRenderer.send('capture-crop-done', dataUrl),
  cancelCapture: () => ipcRenderer.send('capture-cancel'),
});
