'use strict';
/*
 * Logika MURNI pengatur unduhan browser akun (1.0.34).
 *
 * Node murni (tanpa Electron) — pola yang sama seperti store.js —
 * supaya bisa diuji headless lewat test/unduhan.test.js. Proses
 * utama (main.js) memakai fungsi-fungsi di sini untuk:
 *  - membersihkan nama berkas usulan server sebelum ditawarkan
 *    ke dialog Simpan macOS,
 *  - memetakan nama partisi webview (persist:mp-akun-<id>) ke id
 *    akun pemilik sesi (partisi lain -> null = bukan sesi akun),
 *  - memutuskan entri menu konteks webview tamu dari params
 *    Electron (mediaType/srcURL/linkURL/selectionText/isEditable)
 *    sebagai daftar KUNCI; main.js yang menerjemahkan kunci ke
 *    MenuItem berlabel + aksi.
 *
 * Berkas ini TIDAK tahu dialog/Menu/Notification — semua efek
 * samping Electron hidup di main.js.
 */

/* Nama berkas aman buat dialog Simpan + sistem berkas macOS:
 * buang pemisah jalur + karakter kontrol, rapikan titik/spasi di
 * tepi, batasi panjang, dan beri nama bawaan bila kosong. */
function bersihkanNamaBerkas(nama) {
  let s = String(nama == null ? '' : nama);
  // Buang komponen jalur apa pun (server nakal bisa mengusulkan
  // "../../x" — dialog Simpan hanya boleh menerima nama polos).
  s = s.split(/[\\/]/).pop() || '';
  // Karakter kontrol + karakter terlarang di nama berkas macOS.
  s = s.replace(/[\u0000-\u001f\u007f:]/g, '_');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^\.+/, '').trim();
  if (s.length > 120) {
    const titik = s.lastIndexOf('.');
    const ekst = titik > 0 ? s.slice(titik).slice(0, 12) : '';
    s = s.slice(0, 120 - ekst.length) + ekst;
  }
  return s || 'unduhan';
}

/* Nama berkas cadangan dari URL bila server tidak mengusulkan
 * nama (getFilename kosong): ambil segmen terakhir jalur URL,
 * dekode persen, lalu bersihkan seperti biasa. */
function namaBerkasDariUrl(url) {
  let s = '';
  try {
    const u = new URL(String(url || ''));
    const seg = u.pathname.split('/').filter(Boolean).pop() || '';
    try { s = decodeURIComponent(seg); } catch (err) { s = seg; }
  } catch (err) { s = ''; }
  return bersihkanNamaBerkas(s);
}

/* Partisi sesi akun berbentuk persis "persist:mp-akun-<id>".
 * Kembalikan <id> (bisa id bawaan "luna" dsb. atau id slot);
 * partisi lain (sesi bawaan "", partisi asing) -> null. */
function idAkunDariPartisi(partition) {
  const m = /^persist:mp-akun-([A-Za-z0-9_-]+)$/.exec(String(partition || ''));
  return m ? m[1] : null;
}

/* Keputusan entri menu konteks webview tamu. params = objek
 * context-menu Electron (atau bentuk tiruannya di uji). Hasil:
 * daftar kunci berurutan tampil; pemisah ditulis sebagai
 * 'pemisah'. Kuncinya:
 *   simpan-gambar   -> "Simpan Gambar sebagai…"
 *   salin-gambar    -> "Salin Gambar"
 *   simpan-video    -> "Simpan Video sebagai…"
 *   simpan-audio    -> "Simpan Audio sebagai…"
 *   simpan-tautan   -> "Simpan Tautan sebagai…"
 *   salin-tautan    -> "Salin Alamat Tautan"
 *   salin-teks      -> "Salin" (pilihan teks)
 *   potong/salin-tempel/… entri edit standar untuk kolom isian.
 * Menu sengaja ramping: hanya simpan/salin yang relevan dengan
 * konteks klik — bukan menu pengembang penuh. */
function entriMenuKonteks(params) {
  const p = params || {};
  const entri = [];
  const media = String(p.mediaType || 'none');
  const adaTautan = !!p.linkURL;
  if (media === 'image' && p.srcURL) {
    entri.push('simpan-gambar', 'salin-gambar');
  } else if (media === 'video' && p.srcURL) {
    entri.push('simpan-video');
  } else if (media === 'audio' && p.srcURL) {
    entri.push('simpan-audio');
  }
  if (adaTautan) {
    if (entri.length) entri.push('pemisah');
    entri.push('simpan-tautan', 'salin-tautan');
  }
  if (p.isEditable) {
    if (entri.length) entri.push('pemisah');
    entri.push('potong', 'salin-edit', 'tempel');
  } else if (String(p.selectionText || '').trim()) {
    if (entri.length) entri.push('pemisah');
    entri.push('salin-teks');
  }
  return entri;
}

module.exports = { bersihkanNamaBerkas, namaBerkasDariUrl, idAkunDariPartisi, entriMenuKonteks };
