'use strict';
/*
 * Uji BERBAGI FILE Mode Hub (1.0.29) — headless.
 *
 * Perintah pemilik: gambar/file/link beneran harus bisa
 * dikirim ke grup. Membuktikan:
 * 1. Helper murni lampiran (blok berpenanda hub di app.js,
 *    dijalankan di vm): payload POST /files dari data URL,
 *    penolakan ukuran >30 MB (tepat 30 MB masih boleh),
 *    format ukuran tampil, baris tautan lampiran untuk teks
 *    bel/antar-bangun, linkify URL di isi pesan (teks tetap
 *    ter-escape, tanda baca penutup tak terbungkus), dan
 *    HTML pratinjau lampiran (gambar/video/chip file).
 * 2. Kewajiban sumber: kirimGrupHub mengunggah lewat
 *    hubMinta('/files') lalu POST /messages membawa field
 *    attachment; feed hub merender hubLinkify +
 *    hubLampiranHtml; staging Mode Hub membaca file mentah
 *    (tipe apa pun) dengan penolakan 30 MB yang jelas; CSP
 *    mengizinkan img/media https (pratinjau dari hub);
 *    berkas terlindung tetap bebas logika hub.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');
const relayJs = fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
const storeJs = fs.readFileSync(path.join(__dirname, '../src/store.js'), 'utf8');

/* ---------- 1. Helper murni dari blok berpenanda ---------- */
const start = appJs.indexOf('/*mp-hub-helpers-start*/');
const end = appJs.indexOf('/*mp-hub-helpers-end*/');
assert.ok(start >= 0 && end > start, 'blok helper hub berpenanda harus ada di app.js');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(
  appJs.slice(start, end) +
  '\n;globalThis.__lamp = { HUB_LAMPIRAN_MAKS, hubLampiranDitolak, hubBerkasDariDataUrl, hubUkuranTampil, hubTeksLampiran, hubLinkify, hubLampiranHtml };',
  ctx
);
const {
  HUB_LAMPIRAN_MAKS, hubLampiranDitolak, hubBerkasDariDataUrl,
  hubUkuranTampil, hubTeksLampiran, hubLinkify, hubLampiranHtml
} = ctx.__lamp;

// Batas: keputusan pemilik 30 MB — tepat 30 MB boleh, +1 byte ditolak.
assert.strictEqual(HUB_LAMPIRAN_MAKS, 30 * 1024 * 1024, 'batas lampiran hub = 30 MB');
assert.strictEqual(hubLampiranDitolak(0), false);
assert.strictEqual(hubLampiranDitolak(HUB_LAMPIRAN_MAKS), false, 'tepat 30 MB masih boleh');
assert.strictEqual(hubLampiranDitolak(HUB_LAMPIRAN_MAKS + 1), true, '30 MB + 1 byte ditolak');
assert.strictEqual(hubLampiranDitolak(NaN), true, 'ukuran tak terbaca ditolak');
assert.strictEqual(hubLampiranDitolak(-5), true, 'ukuran negatif ditolak');

// Payload POST /files dari data URL ter-stage.
{
  const berkas = hubBerkasDariDataUrl({
    name: 'still.png', mime: 'image/png',
    dataUrl: 'data:image/png;base64,iVBORw0KGgo='
  });
  assert.deepStrictEqual(
    { name: berkas.name, mime: berkas.mime, data: berkas.data },
    { name: 'still.png', mime: 'image/png', data: 'iVBORw0KGgo=' },
    'data URL dipecah jadi {name, mime, data} persis bentuk POST /files');
  const generik = hubBerkasDariDataUrl({
    name: 'naskah.pdf', mime: '',
    dataUrl: 'data:application/pdf;base64,JVBERi0='
  });
  assert.strictEqual(generik.mime, 'application/pdf', 'mime mengikuti data URL');
  assert.strictEqual(hubBerkasDariDataUrl({ name: 'x', dataUrl: 'bukan-data-url' }), null, 'bukan data URL -> null');
  assert.strictEqual(hubBerkasDariDataUrl(null), null);
  assert.strictEqual(hubBerkasDariDataUrl({ name: 'x' }), null);
}

// Ukuran tampil: koma desimal Bahasa Indonesia.
assert.strictEqual(hubUkuranTampil(0), '0 B');
assert.strictEqual(hubUkuranTampil(512), '512 B');
assert.strictEqual(hubUkuranTampil(1536), '1,5 KB');
assert.strictEqual(hubUkuranTampil(30 * 1024 * 1024), '30,0 MB');
assert.strictEqual(hubUkuranTampil(undefined), '0 B');

// Baris lampiran untuk teks bel/antar-bangun: tautan utuh.
{
  const att = { url: 'https://hub/files/abc.png', name: 'still.png', mime: 'image/png', size: 2048 };
  assert.strictEqual(
    hubTeksLampiran(att),
    '\n[Lampiran: still.png (2,0 KB) — https://hub/files/abc.png]',
    'teks bel membawa nama + ukuran + tautan file');
  assert.strictEqual(hubTeksLampiran(null), '');
  assert.strictEqual(hubTeksLampiran({ name: 'tanpa url' }), '', 'tanpa url = tanpa baris');
}

// Linkify: teks ter-escape, URL jadi tautan, tanda baca
// penutup kalimat tidak ikut terbungkus.
{
  assert.strictEqual(hubLinkify('halo semua'), 'halo semua');
  assert.strictEqual(
    hubLinkify('cek https://contoh.id/foto.png ya'),
    'cek <a href="https://contoh.id/foto.png" target="_blank" rel="noreferrer">https://contoh.id/foto.png</a> ya');
  assert.strictEqual(
    hubLinkify('unduh di https://contoh.id/a.zip.'),
    'unduh di <a href="https://contoh.id/a.zip" target="_blank" rel="noreferrer">https://contoh.id/a.zip</a>.',
    'titik penutup kalimat tidak terbungkus tautan');
  assert.strictEqual(
    hubLinkify('<b>tebal</b> & "kutip"'),
    '&lt;b&gt;tebal&lt;/b&gt; &amp; &quot;kutip&quot;',
    'HTML mentah dari pesan tetap ter-escape (tidak bisa menyuntik)');
  assert.strictEqual(hubLinkify(''), '');
  assert.strictEqual(hubLinkify(null), '');
}

// Pratinjau lampiran di feed.
{
  const url = 'https://proyek.supabase.co/storage/v1/object/public/hub-files/u.png';
  assert.strictEqual(hubLampiranHtml(null), '');
  assert.strictEqual(hubLampiranHtml({ name: 'x' }), '', 'tanpa url = tanpa pratinjau');
  const img = hubLampiranHtml({ url, name: 'still.png', mime: 'image/png', size: 10 });
  assert.ok(img.includes('<img class="msg-media"') && img.includes('src="' + url + '"'), 'gambar tampil sebagai img.msg-media');
  assert.ok(img.includes('href="' + url + '"'), 'gambar dibungkus tautan buka-penuh');
  const vid = hubLampiranHtml({ url, name: 'klip.mp4', mime: 'video/mp4', size: 10 });
  assert.ok(vid.includes('<video class="msg-media" controls') && vid.includes('src="' + url + '"'), 'video tampil sebagai pemutar');
  const chip = hubLampiranHtml({ url, name: 'naskah.pdf', mime: 'application/pdf', size: 1536 });
  assert.ok(chip.includes('hub-file-chip') && chip.includes('naskah.pdf') && chip.includes('1,5 KB'), 'file lain tampil sebagai chip nama + ukuran');
  const jahat = hubLampiranHtml({ url: 'https://x.id/"><script>', name: '<b>n</b>', mime: 'text/plain', size: 1 });
  assert.ok(!jahat.includes('<script>') && !jahat.includes('<b>n</b>'), 'nama/url lampiran ter-escape');
}

/* ---------- 2. Kewajiban sumber: pemasangan ---------- */
{
  const awal = appJs.indexOf('function kirimGrupHub(');
  const akhir = appJs.indexOf('async function hubAntarBangun(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes("hubMinta('/files', {"), 'kirimGrupHub mengunggah file lewat POST /files hub');
  assert.ok(badan.includes('hubBerkasDariDataUrl(att)'), 'payload unggah dibangun dari data URL ter-stage');
  assert.ok(badan.includes('const kiriman = { channel: hubSlugChannel(g.name), body: text, attachment };') &&
    badan.includes('body: JSON.stringify(kiriman)'),
    'POST /messages membawa field attachment sesudah unggah (1.0.30: objek kiriman, reply_to ditambah bila membalas)');
  assert.ok(badan.includes('hubLampiranDitolak(att.size)'), 'kirimGrupHub menolak lampiran >30 MB sebelum mengunggah');
  assert.ok(badan.includes('melebihi batas 30 MB'), 'pesan penolakan menyebut batas 30 MB dengan jelas');
  assert.ok(!badan.includes('bukan file aslinya'), 'catatan lama "bukan file aslinya" pensiun di Mode Hub — file kini beneran terkirim');
  assert.ok(badan.includes('const isiBel = text + hubTeksLampiran(attachment);'), 'antar-bangun membawa tautan lampiran');
}
// Feed hub: linkify + pratinjau di kedua cabang kartu.
{
  const awal = appJs.indexOf('function renderHubFeed(');
  const akhir = appJs.indexOf('function renderHubToggle(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.strictEqual(badan.split('hubLinkify(msg.body)').length - 1, 2, 'isi pesan feed hub di-linkify di kartu pemilik + anggota');
  assert.strictEqual(badan.split('hubLampiranHtml(msg.attachment)').length - 1, 2, 'pratinjau lampiran dirender di kartu pemilik + anggota');
}
// Staging Mode Hub: cabang mentah sebelum prosesLampiran relay.
{
  const awal = appJs.indexOf("$('#f-lampiran').addEventListener('change'");
  const cabang = appJs.indexOf('hubLampiranDitolak(file.size)', awal);
  const relay = appJs.indexOf('prosesLampiran(file,', awal);
  assert.ok(awal >= 0 && cabang > awal && relay > cabang, 'staging Mode Hub (penolakan 30 MB) mendahului jalur relay');
  assert.ok(appJs.slice(awal, relay).includes('hubModeAktif(gLamp)'), 'cabang staging hanya untuk grup Mode Hub');
  assert.ok(appJs.slice(awal, relay).includes('size: file.size'), 'lampiran hub ter-stage membawa ukuran byte asli');
}
// CSP + input file: pratinjau https bisa tampil, tipe apa pun bisa dipilih.
assert.ok(/img-src[^;]*https:/.test(html), 'CSP img-src harus mengizinkan https (pratinjau gambar dari hub)');
assert.ok(/media-src[^;]*https:/.test(html), 'CSP media-src harus mengizinkan https (pratinjau video dari hub)');
assert.ok(!html.includes('accept="image/png'), 'input lampiran tidak lagi membatasi tipe (Mode Hub = tipe apa pun)');
assert.ok(css.includes('.hub-file-chip'), 'styles.css menggaya chip file lampiran hub');

// Berkas terlindung tetap bebas logika hub/lampiran.
[relayJs, mainJs, preloadJs, storeJs].forEach((src, i) => {
  assert.ok(!src.includes('hubLampiran') && !src.includes('/files'), 'berkas terlindung #' + i + ' tidak boleh memuat logika lampiran hub');
});

// Versi konsisten 1.0.30.
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version, '1.0.34', 'package.json harus versi 1.0.34');
assert.ok(html.includes('v1.0.34'), 'footer sidebar harus v1.0.34');

console.log('SEMUA TES LAMPIRAN LOLOS: batas 30 MB (tepat boleh, +1 ditolak, NaN/negatif ditolak); payload POST /files dari data URL ({name, mime, data} persis, mime mengikuti data URL, bukan data URL -> null); ukuran tampil koma desimal (B/KB/MB); baris tautan lampiran untuk bel (nama + ukuran + URL utuh, tanpa URL = kosong); linkify (URL jadi tautan klik, titik penutup tidak terbungkus, HTML mentah ter-escape); pratinjau (gambar img.msg-media + tautan buka-penuh, video pemutar, file lain chip nama+ukuran, nama/url jahat ter-escape); pemasangan (kirimGrupHub: tolak >30 MB -> unggah /files -> POST /messages ber-attachment -> antar-bangun ber-tautan; feed linkify+pratinjau dua cabang; staging hub mentah mendahului relay; CSP img/media https; input tanpa batas tipe; berkas terlindung bersih; versi 1.0.30).');
