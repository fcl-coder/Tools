const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('translatorAPI', {
  translate: (payload) => ipcRenderer.invoke('translate', payload),
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (patch) => ipcRenderer.invoke('save-config', patch),
  togglePin: () => ipcRenderer.invoke('toggle-pin'),
  hideWindow: () => ipcRenderer.invoke('hide-window'),
  copyAndHide: (text) => ipcRenderer.invoke('copy-and-hide', text),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  getOfflineStatus: () => ipcRenderer.invoke('get-offline-status'),
  preloadOfflineModels: () => ipcRenderer.invoke('preload-offline-models'),
  startScreenshotOcr: () => ipcRenderer.invoke('start-screenshot-ocr'),
  onOfflineProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on('offline-progress', handler);
    return () => ipcRenderer.removeListener('offline-progress', handler);
  },
  onWindowFocused: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('window-focused', handler);
    return () => ipcRenderer.removeListener('window-focused', handler);
  },
  onExternalText: (callback) => {
    const handler = (_, payload) => callback(payload);
    ipcRenderer.on('external-text', handler);
    return () => ipcRenderer.removeListener('external-text', handler);
  },
  onStatusToast: (callback) => {
    const handler = (_, message) => callback(message);
    ipcRenderer.on('status-toast', handler);
    return () => ipcRenderer.removeListener('status-toast', handler);
  },
});
