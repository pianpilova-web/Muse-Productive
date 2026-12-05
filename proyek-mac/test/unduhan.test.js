'use strict';
/*
 * Uji PENGATUR UNDUHAN BROWSER AKUN (1.0.34) — headless.
 *
 * Keluhan lapangan pemilik (2026-12-06): dari browser akun di
 * Mac tidak bisa menyimpan gambar/video/file apa pun. Diagnosis
 * dari kode: grep will-download/download di src/*.js pada
 * 1.0.33 = KOSONG — unduhan webview tamu memang tidak pernah
 * ditangani. Obatnya di proses utama (satu-satunya tempat API
 * sesi/dialog/menu Electron hidup):
 *  - will-download per sesi partisi webview -> dialog Simpan
 *    bawaan macOS (bawaan folder Downloads pemilik) -> selesai/
 *    gagal diberitahu lewat notifikasi; klik notifikasi selesai
 *    menyorot berkas di Finder (showItemInFolder).
 *  - menu konteks webview tamu: Simpan Gambar/Video/Audio/
 *    Tautan sebagai… sesuai konteks klik.
 * Logika murninya di src/unduhan.js (Node murni, pola store.js).
 *
 * Uji ini membuktikan:
 * 1. bersihkanNamaBerkas: jalur traversal dibuang, karakter
 *    kontrol/kolon diganti, kosong -> "unduhan", nama panjang
 *    dipotong dengan ekstensi selamat, nama normal utuh.
 * 2. namaBerkasDariUrl: segmen terakhir + dekode persen; URL
 *    tanpa nama -> "unduhan".
 * 3. idAkunDariPartisi: persist:mp-akun-<id> -> <id> (bawaan +
 *    slot); partisi lain/kosong -> null.
 * 4. entriMenuKonteks: gambar/video/audio/tautan/teks
 *    terseleksi/kolom isian -> daftar kunci persis; halaman
 *    polos -> menu kosong.
 * 5. Kewajiban sumber: main.js mendaftarkan will-download
 *    sekali per sesi + dialog berbawaan Downloads +
 *    showItemInFolder + menu konteks downloadURL/copyImageAt;
 *    berkas terlindung (relay/store/preload/styles) bebas
 *    logika unduhan; pembuatan jendela tidak berubah
 *    (tidak ada ready-to-show/show:false); versi 1.0.34.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { bersihkanNamaBerkas, namaBerkasDariUrl, idAkunDariPartisi, entriMenuKonteks } =
  require(path.join(__dirname, '../src/unduhan.js'));
const mainJs = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const relayJs = fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8');
const storeJs = fs.readFileSync(path.join(__dirname, '../src/store.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
const stylesCss = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');

/* ---------- 1. bersihkanNamaBerkas ---------- */
assert.strictEqual(bersihkanNamaBerkas('laporan.pdf'), 'laporan.pdf');
assert.strictEqual(bersihkanNamaBerkas('../../rahasia.txt'), 'rahasia.txt', 'traversal harus dibuang');
assert.strictEqual(bersihkanNamaBerkas('..\\..\\win.exe'), 'win.exe', 'pemisah Windows juga dibuang');
assert.strictEqual(bersihkanNamaBerkas('a:b.png'), 'a_b.png', 'kolon diganti');
assert.strictEqual(bersihkanNamaBerkas(''), 'unduhan');
assert.strictEqual(bersihkanNamaBerkas(null), 'unduhan');
assert.strictEqual(bersihkanNamaBerkas('   '), 'unduhan');
assert.strictEqual(bersihkanNamaBerkas('...'), 'unduhan', 'titik saja bukan nama');
assert.strictEqual(bersihkanNamaBerkas('  spasi  ganda .jpg '), 'spasi ganda .jpg', 'spasi diringkas + tepi dirapikan');
const panjang = 'a'.repeat(200) + '.zip';
const terpotong = bersihkanNamaBerkas(panjang);
assert.ok(terpotong.length <= 120 && terpotong.endsWith('.zip'), 'nama panjang dipotong, ekstensi selamat: ' + terpotong);

/* ---------- 2. namaBerkasDariUrl ---------- */
assert.strictEqual(namaBerkasDariUrl('https://contoh.id/berkas/laporan%20final.pdf?x=1'), 'laporan final.pdf');
assert.strictEqual(namaBerkasDariUrl('https://contoh.id/app.apk'), 'app.apk');
assert.strictEqual(namaBerkasDariUrl('https://contoh.id/'), 'unduhan');
assert.strictEqual(namaBerkasDariUrl('bukan url'), 'unduhan');
assert.strictEqual(namaBerkasDariUrl(''), 'unduhan');

/* ---------- 3. idAkunDariPartisi ---------- */
assert.strictEqual(idAkunDariPartisi('persist:mp-akun-luna'), 'luna');
assert.strictEqual(idAkunDariPartisi('persist:mp-akun-manohara'), 'manohara');
assert.strictEqual(idAkunDariPartisi('persist:mp-akun-akun-x7y8'), 'akun-x7y8', 'id slot juga terpetakan');
assert.strictEqual(idAkunDariPartisi(''), null);
assert.strictEqual(idAkunDariPartisi('persist:lain'), null);
assert.strictEqual(idAkunDariPartisi('mp-akun-luna'), null, 'tanpa awalan persist: bukan partisi akun');
assert.strictEqual(idAkunDariPartisi(null), null);

/* ---------- 4. entriMenuKonteks ---------- */
assert.deepStrictEqual(
  entriMenuKonteks({ mediaType: 'image', srcURL: 'https://x/a.png' }),
  ['simpan-gambar', 'salin-gambar']);
assert.deepStrictEqual(
  entriMenuKonteks({ mediaType: 'video', srcURL: 'https://x/a.mp4' }),
  ['simpan-video']);
assert.deepStrictEqual(
  entriMenuKonteks({ mediaType: 'audio', srcURL: 'https://x/a.mp3' }),
  ['simpan-audio']);
assert.deepStrictEqual(
  entriMenuKonteks({ mediaType: 'none', linkURL: 'https://x/halaman' }),
  ['simpan-tautan', 'salin-tautan']);
assert.deepStrictEqual(
  entriMenuKonteks({ mediaType: 'image', srcURL: 'https://x/a.png', linkURL: 'https://x/h' }),
  ['simpan-gambar', 'salin-gambar', 'pemisah', 'simpan-tautan', 'salin-tautan'],
  'gambar di dalam tautan: dua kelompok terpisah pemisah');
assert.deepStrictEqual(
  entriMenuKonteks({ mediaType: 'none', selectionText: 'halo' }),
  ['salin-teks']);
assert.deepStrictEqual(
  entriMenuKonteks({ mediaType: 'none', isEditable: true, selectionText: 'halo' }),
  ['potong', 'salin-edit', 'tempel']);
assert.deepStrictEqual(entriMenuKonteks({ mediaType: 'none' }), [], 'halaman polos: tidak ada menu');
assert.deepStrictEqual(entriMenuKonteks({}), []);
assert.deepStrictEqual(entriMenuKonteks(null), []);
assert.deepStrictEqual(
  entriMenuKonteks({ mediaType: 'image' }), [], 'gambar tanpa srcURL tidak menawarkan simpan');

/* ---------- 5. Kewajiban sumber ---------- */
assert.ok(mainJs.includes("require('./unduhan')"), 'main.js harus memakai logika murni unduhan.js');
assert.ok(mainJs.includes("sesi.on('will-download'"), 'main.js harus mendaftarkan will-download per sesi');
assert.ok(mainJs.includes('sesiBerpengaturUnduhan'), 'pendaftaran harus sekali per sesi (penjaga Set)');
assert.ok(mainJs.includes('pasangPengaturUnduhan(contents.session)'), 'webview baru harus memasang pengatur di sesinya');
assert.ok(mainJs.includes('pasangMenuKonteksWebview(contents)'), 'webview baru harus memasang menu konteks');
assert.ok(mainJs.includes('dialog.showSaveDialog'), 'unduhan harus lewat dialog Simpan macOS');
assert.ok(mainJs.includes("app.getPath('downloads')"), 'dialog harus berbawaan folder Downloads pemilik');
assert.ok(mainJs.includes('shell.showItemInFolder'), 'klik kabar selesai harus menyorot berkas di Finder');
assert.ok(mainJs.includes("contents.on('context-menu'"), 'menu konteks webview tamu harus terdaftar');
assert.ok(mainJs.includes('contents.downloadURL'), 'entri Simpan… harus mengunduh lewat downloadURL');
assert.ok(mainJs.includes('contents.copyImageAt'), 'Salin Gambar harus memakai copyImageAt');
assert.ok(mainJs.includes('Simpan Gambar sebagai…') && mainJs.includes('Simpan Video sebagai…') && mainJs.includes('Simpan Tautan sebagai…'),
  'label menu simpan harus ada');
for (const [nama, isi] of [['relay.js', relayJs], ['store.js', storeJs], ['preload.js', preloadJs], ['styles.css', stylesCss]]) {
  assert.ok(!isi.includes('will-download') && !isi.includes('showSaveDialog'),
    nama + ' terlindung: tidak boleh memuat logika unduhan');
}
assert.ok(!mainJs.includes("on('ready-to-show'") && !mainJs.includes('show: false'),
  'pembuatan jendela tidak boleh berubah (pelajaran 1.0.1/1.0.2)');
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version, '1.0.34',
  'package.json harus versi 1.0.34');
assert.ok(html.includes('v1.0.34'), 'footer sidebar harus v1.0.34');

console.log('SEMUA TES UNDUHAN LOLOS: nama berkas dibersihkan (traversal/kontrol/kolon/kosong/panjang); nama dari URL; partisi persist:mp-akun-<id> terpetakan (lainnya null); entri menu konteks per media/tautan/teks/isian persis; main.js memasang will-download sekali per sesi + dialog Simpan berbawaan Downloads + showItemInFolder + menu downloadURL/copyImageAt; berkas terlindung bersih; pembuatan jendela utuh; versi 1.0.34.');
