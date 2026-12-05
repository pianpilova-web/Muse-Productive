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
 *
 * v1.0.34: file ini menampung pengatur unduhan + menu konteks
 * simpan buat webview akun (will-download per sesi partisi +
 * dialog Simpan macOS + notifikasi selesai yang bisa diklik ke
 * Finder). Logika murninya hidup di unduhan.js (Node murni,
 * teruji headless). Pembuatan jendela tetap persis 1.0.0.
 */
const { app, BrowserWindow, ipcMain, powerSaveBlocker, dialog, Menu, Notification, shell, clipboard } = require('electron');
const path = require('path');
const { Store } = require('./store');
const { bersihkanNamaBerkas, namaBerkasDariUrl, entriMenuKonteks } = require('./unduhan');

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
    // PENGATUR UNDUHAN + MENU SIMPAN (1.0.34): unduhan dari
    // browser akun sebelumnya tidak tertangani sama sekali
    // (grep will-download di 1.0.33 = kosong; pemilik tidak bisa
    // menyimpan gambar/video/file dari webview akun). Daftarkan
    // pengatur unduhan di sesi partisi webview ini (sekali per
    // sesi) + menu konteks simpan di webview ini. Pembuatan
    // jendela TIDAK disentuh — ini kebijakan isi webview, pola
    // yang sama seperti anti-throttling di bawah.
    pasangPengaturUnduhan(contents.session);
    pasangMenuKonteksWebview(contents);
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

/* ---------- Pengatur unduhan browser akun (1.0.34) ---------- */

// Sesi yang sudah dipasangi will-download (satu handler per
// sesi partisi — webview baru dari partisi yang sama tidak
// mendaftar ulang).
const sesiBerpengaturUnduhan = new Set();

// Kabar unduhan yang terlihat pemilik: notifikasi macOS.
// Klik notifikasi selesai -> berkas disorot di Finder
// (shell.showItemInFolder). Kegagalan tampil jujur juga.
function kabarUnduhan(judul, isi, jalurBerkas) {
  console.log('[unduhan]', judul, '-', isi);
  try {
    if (!Notification.isSupported()) return;
    const notif = new Notification({ title: judul, body: isi });
    if (jalurBerkas) {
      notif.on('click', () => {
        try { shell.showItemInFolder(jalurBerkas); } catch (err) { /* berkas sudah pindah/hilang */ }
      });
    }
    notif.show();
  } catch (err) { /* notifikasi tidak tersedia: log konsol di atas tetap ada */ }
}

function pasangPengaturUnduhan(sesi) {
  if (!sesi || sesiBerpengaturUnduhan.has(sesi)) return;
  sesiBerpengaturUnduhan.add(sesi);
  sesi.on('will-download', (_event, item) => {
    const namaMentah = item.getFilename() || namaBerkasDariUrl(item.getURL());
    const nama = bersihkanNamaBerkas(namaMentah);
    const win = BrowserWindow.getAllWindows()[0] || null;
    // Tahan dulu: tanpa setSavePath, Electron menyimpan sendiri
    // sebelum pemilik memilih lokasi. Dialog Simpan bawaan
    // macOS berbawaan folder Downloads pemilik.
    try { item.pause(); } catch (err) { /* item sudah jalan: dialog tetap ditawarkan */ }
    let selesaiDicatat = false;
    item.once('done', (_e, state) => {
      if (selesaiDicatat) return;
      selesaiDicatat = true;
      if (state === 'completed') {
        kabarUnduhan('Unduhan selesai', nama + ' — klik untuk membuka di Finder', item.getSavePath());
      } else if (state === 'interrupted') {
        kabarUnduhan('Unduhan gagal', nama + ' terputus di tengah jalan.');
      }
      // state 'cancelled' = pemilik sendiri membatalkan dialog: senyap.
    });
    dialog.showSaveDialog(win, {
      title: 'Simpan unduhan',
      defaultPath: path.join(app.getPath('downloads'), nama)
    }).then((hasil) => {
      if (hasil.canceled || !hasil.filePath) {
        try { item.cancel(); } catch (err) { /* sudah selesai */ }
        return;
      }
      item.setSavePath(hasil.filePath);
      try { item.resume(); } catch (err) { /* sudah jalan */ }
    }).catch(() => {
      try { item.cancel(); } catch (err) { /* sudah selesai */ }
    });
  });
}

/* ---------- Menu konteks simpan di webview akun (1.0.34) ---------- */

function pasangMenuKonteksWebview(contents) {
  contents.on('context-menu', (_event, params) => {
    const kunci = entriMenuKonteks(params);
    if (!kunci.length) return;
    const unduh = (url) => { if (url) contents.downloadURL(url); };
    const pembuat = {
      'simpan-gambar': () => ({ label: 'Simpan Gambar sebagai…', click: () => unduh(params.srcURL) }),
      'salin-gambar': () => ({ label: 'Salin Gambar', click: () => contents.copyImageAt(params.x, params.y) }),
      'simpan-video': () => ({ label: 'Simpan Video sebagai…', click: () => unduh(params.srcURL) }),
      'simpan-audio': () => ({ label: 'Simpan Audio sebagai…', click: () => unduh(params.srcURL) }),
      'simpan-tautan': () => ({ label: 'Simpan Tautan sebagai…', click: () => unduh(params.linkURL) }),
      'salin-tautan': () => ({ label: 'Salin Alamat Tautan', click: () => clipboard.writeText(params.linkURL || '') }),
      'salin-teks': () => ({ label: 'Salin', role: 'copy' }),
      'potong': () => ({ label: 'Potong', role: 'cut' }),
      'salin-edit': () => ({ label: 'Salin', role: 'copy' }),
      'tempel': () => ({ label: 'Tempel', role: 'paste' }),
      'pemisah': () => ({ type: 'separator' })
    };
    const menu = Menu.buildFromTemplate(kunci.map((k) => pembuat[k]()).filter(Boolean));
    const win = BrowserWindow.getAllWindows()[0] || null;
    menu.popup(win ? { window: win } : undefined);
  });
}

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
