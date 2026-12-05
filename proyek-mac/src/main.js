'use strict';
/*
 * Proses utama Muse Productive (Electron).
 * - Membuat jendela aplikasi.
 * - Menjembatani penyimpanan JSON lokal (store.js) lewat IPC.
 * - Mengizinkan jendela popup dari webview anggota (halaman login
 *   pihak ketiga, misalnya tombol "masuk dengan Google" di situs Muse).
 *
 * Sesi login tiap anggota hidup di partisi webview-nya sendiri
 * (persist:mp-akun-<id>) yang dikelola Electron di folder userData
 * perangkat ini. Aplikasi tidak pernah melihat atau menyimpan kata sandi.
 *
 * v1.0.3: file ini SENGAJA dikembalikan persis ke perilaku 1.0.0 —
 * jendela langsung dibuat tampil (tanpa show:false / ready-to-show /
 * timer cadangan), tanpa log startup, tanpa switch GPU apa pun.
 * Rantai startup tambahan di 1.0.1/1.0.2 terbukti bikin aplikasi tidak
 * pernah tampil di Mac pemilik (ikon cuma mantul-mantul), sedangkan
 * 1.0.0 kebuka normal dan dipakai berjam-jam. Perbaikan 1.0.3 semuanya
 * di sisi renderer (app.js): bug foto avatar, Enter = kirim, dan relay
 * grup otomatis penuh dengan status hidup per anggota.
 */
const { app, BrowserWindow, ipcMain, powerSaveBlocker } = require('electron');
const path = require('path');
const { Store } = require('./store');

let store = null;
let appSuspensionBlockerId = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: '#0e1116',
    title: 'Muse Productive',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler(() => ({ action: 'allow' }));
    // ANTI-THROTTLING LATAR (1.0.11): halaman anggota yang
    // tersembunyi tidak boleh di-throttle/dibekukan Chromium —
    // bukti lapangan 1.0.10 menunjukkan DOM webview latar membeku
    // (balasan tidak pernah terbaca, satu panggilan guest tidak
    // kembali) sementara ruang yang terlihat lolos. Ini BUKAN
    // perubahan pembuatan jendela (yang terlarang dari pelajaran
    // 1.0.1/1.0.2); hanya kebijakan throttle isi webview.
    try {
      if (typeof contents.setBackgroundThrottling === 'function') {
        contents.setBackgroundThrottling(false);
      }
    } catch (err) { /* API tidak tersedia di versi ini: atribut webpreferences renderer tetap berlaku */ }
  }
});

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));

  // Cegah App Nap / suspensi aplikasi selama aplikasi jalan
  // (1.0.11): macOS menidurkan aplikasi latar, dan webview anggota
  // ikut membeku — persis pola kegagalan berkas lapangan 1.0.10.
  try {
    appSuspensionBlockerId = powerSaveBlocker.start('prevent-app-suspension');
  } catch (err) {
    console.error('powerSaveBlocker gagal dimulai:', err);
  }

  ipcMain.handle('store:load', () => store.load());
  // Kamera diagnostik (1.0.8): renderer meminta berkas teks
  // diagnostik ditulis ke folder data aplikasi lewat Store.writeDiag
  // (nama disanitasi di sana). Error ditelan -> null, supaya kegagalan
  // menulis diagnostik tidak pernah mengganggu relay.
  ipcMain.handle('diag:write', (_event, name, content) => {
    try {
      return store.writeDiag(name, content);
    } catch (err) {
      console.error('Gagal menulis berkas diagnostik:', err);
      return null;
    }
  });
  ipcMain.on('store:save', (_event, data) => {
    try {
      store.save(data);
    } catch (err) {
      console.error('Gagal menyimpan data:', err);
    }
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
