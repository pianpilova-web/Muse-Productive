'use strict';
/* Jembatan aman renderer <-> proses utama: penyimpanan data +
 * penulisan berkas diagnostik (1.0.8) ke folder data aplikasi. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('store:load'),
  saveData: (data) => ipcRenderer.send('store:save', data),
  writeDiag: (name, content) => ipcRenderer.invoke('diag:write', name, content)
});
