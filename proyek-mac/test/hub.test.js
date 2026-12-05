'use strict';
/*
 * Uji Mode Hub (1.0.25) — headless.
 *
 * Mode Hub adalah tambahan ADITIF di atas basis 1.0.24
 * (perintah pemilik: yang sudah bisa jangan diobrak-abrik):
 * grup yang saklar Hub-nya menyala menjadi jendela hub tim
 * (feed membaca hub via polling since, kirim = POST non-
 * blocking sebagai pian, relay mati di grup itu). Uji ini
 * membuktikan:
 * 1. Helper murni hub (diekstrak dari blok berpenanda di
 *    app.js, dijalankan di vm): pemetaan nama grup -> slug
 *    channel (tiga grup tetap + aturan slug umum), pencocokan
 *    slug pengirim -> anggota aplikasi, nama tampil pengirim
 *    (pian = Bos, anggota, fallback senderName), logika
 *    polling/since (gabung tanpa dobel, urut naik, lastId
 *    maju, pesan optimistis ber-id negatif tidak ikut),
 *    pembangunan jalur query pesan, dan penyamaran token
 *    (token penuh tidak pernah tampil).
 * 2. Kewajiban sumber: saklar Hub ada di HTML + terikat di
 *    app.js dan hanya menyala bila g.hubMode === true;
 *    cabang kirim hub mendahului mesin relay di kirimGrup;
 *    CSP mengizinkan connect-src https (fetch ke hub);
 *    TIDAK ada token tertanam di kode; berkas terlindung
 *    (relay.js/main.js/preload.js/store.js) tidak memuat
 *    logika hub sama sekali.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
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
  '\n;globalThis.__hub = { HUB_URL_BAWAAN, HUB_POLL_MS, hubSlugChannel, hubCariAnggota, hubNamaTampil, hubGabungPesan, hubPathMessages, hubPesanBangun, hubTokenTersamar };',
  ctx
);
const {
  HUB_URL_BAWAAN, HUB_POLL_MS,
  hubSlugChannel, hubCariAnggota, hubNamaTampil,
  hubGabungPesan, hubPathMessages, hubPesanBangun, hubTokenTersamar
} = ctx.__hub;

assert.strictEqual(HUB_URL_BAWAAN, 'https://muse-productive-hub.travelscoot2234.workers.dev', 'alamat hub bawaan = alamat live');
assert.strictEqual(HUB_POLL_MS, 5000, 'ritme polling = ±5 detik');

// Pemetaan channel: tiga grup yang sudah disediakan pemilik.
assert.strictEqual(hubSlugChannel('Grup Produksi'), 'grup-produksi');
assert.strictEqual(hubSlugChannel('Produksi YT Cerita Pian'), 'produksi-cerita-pian');
assert.strictEqual(hubSlugChannel('Produksi YT Katanya'), 'produksi-katanya');
// Ternormalisasi: huruf besar/kecil + spasi berlebih tidak mengubah hasil.
assert.strictEqual(hubSlugChannel('  grup   PRODUKSI '), 'grup-produksi');
// Aturan umum: huruf kecil, spasi -> -, karakter non [a-z0-9-] dibuang.
assert.strictEqual(hubSlugChannel('Grup Ngonten'), 'grup-ngonten');
assert.strictEqual(hubSlugChannel('Ruang: Diskusi & Santai!'), 'ruang-diskusi-santai');
assert.strictEqual(hubSlugChannel('Proyek 2026 — Bab 2'), 'proyek-2026-bab-2');
assert.strictEqual(hubSlugChannel(''), 'grup', 'nama kosong jatuh ke slug aman');
assert.strictEqual(hubSlugChannel(null), 'grup');

// Pencocokan slug pengirim hub -> anggota aplikasi.
const MEMBERS = [
  { id: 1, name: 'Luna Maya' }, { id: 2, name: 'Ariel Tatum' }, { id: 3, name: 'Dian Sastro' },
  { id: 4, name: 'Mika Tambayong' }, { id: 5, name: 'Manohara' }
];
assert.strictEqual(hubCariAnggota('luna', MEMBERS).name, 'Luna Maya', 'slug = nama depan huruf kecil');
assert.strictEqual(hubCariAnggota('manohara', MEMBERS).name, 'Manohara');
assert.strictEqual(hubCariAnggota('dian', MEMBERS).name, 'Dian Sastro');
assert.strictEqual(hubCariAnggota('luna-maya', MEMBERS).name, 'Luna Maya', 'slug nama lengkap terslug juga cocok');
assert.strictEqual(hubCariAnggota('budi', MEMBERS), null, 'slug tak dikenal = null');
assert.strictEqual(hubCariAnggota('', MEMBERS), null);

// Nama tampil pengirim: pian = nama Bos dari data aplikasi.
assert.strictEqual(hubNamaTampil({ sender: 'pian', senderName: 'Pian' }, MEMBERS, 'Pian'), 'Pian', 'pesan pemilik tampil sebagai Pian');
assert.strictEqual(hubNamaTampil({ sender: 'pian' }, MEMBERS, 'Pian Septian'), 'Pian Septian', 'nama tampil Bos mengikuti data aplikasi');
assert.strictEqual(hubNamaTampil({ sender: 'mika', senderName: 'Mika Tambayong' }, MEMBERS, 'Pian'), 'Mika Tambayong', 'anggota cocok memakai nama tampil aplikasi');
assert.strictEqual(hubNamaTampil({ sender: 'asing', senderName: 'Orang Asing' }, MEMBERS, 'Pian'), 'Orang Asing', 'tak cocok -> senderName dari hub');
assert.strictEqual(hubNamaTampil({ sender: 'asing' }, MEMBERS, 'Pian'), 'asing', 'tak ada senderName -> slug mentah');

// Logika polling/since: muat penuh (since=0) lalu tambahan
// bertahap — tidak ada dobel, urutan naik, lastId selalu id
// terbesar yang diketahui (inilah since putaran berikutnya).
{
  // Array.from di sisi host: daftar hasil fungsi vm dibawa ke
  // realm host dulu supaya deepStrictEqual membandingkan isi,
  // bukan prototipe realm.
  const ids = (arr) => Array.from(arr, (m) => m.id);
  let r = hubGabungPesan([], [{ id: 3, body: 'c' }, { id: 1, body: 'a' }, { id: 2, body: 'b' }]);
  assert.deepStrictEqual(ids(r.pesan), [1, 2, 3], 'muat penuh terurut naik per id');
  assert.strictEqual(r.lastId, 3, 'lastId = id terbesar');
  r = hubGabungPesan(r.pesan, [{ id: 5, body: 'e' }, { id: 4, body: 'd' }]);
  assert.deepStrictEqual(ids(r.pesan), [1, 2, 3, 4, 5], 'polling since menambahkan ekor saja');
  assert.strictEqual(r.lastId, 5);
  r = hubGabungPesan(r.pesan, [{ id: 5, body: 'e' }, { id: 3, body: 'c' }]);
  assert.deepStrictEqual(ids(r.pesan), [1, 2, 3, 4, 5], 'tumpang tindih hasil polling tidak mendobelkan pesan');
  assert.strictEqual(r.lastId, 5, 'lastId tidak mundur');
  r = hubGabungPesan(r.pesan, []);
  assert.strictEqual(r.lastId, 5, 'polling kosong tidak mengubah apa pun');
  // Pesan optimistis lokal (id negatif / bukan angka) tidak
  // pernah masuk daftar server.
  r = hubGabungPesan(r.pesan, [{ id: -99, body: 'optimistis' }, { body: 'tanpa id' }, null]);
  assert.deepStrictEqual(ids(r.pesan), [1, 2, 3, 4, 5], 'pesan sementara tidak tercampur ke daftar hub');
  const kosong = hubGabungPesan([], []);
  assert.strictEqual(kosong.pesan.length, 0, 'kosong -> daftar kosong');
  assert.strictEqual(kosong.lastId, 0, 'kosong -> lastId 0 (since awal)');
}

// Jalur query pesan.
assert.strictEqual(hubPathMessages('grup-produksi', 0), '/messages?channel=grup-produksi&since=0');
assert.strictEqual(hubPathMessages('grup-produksi', 42), '/messages?channel=grup-produksi&since=42');
assert.strictEqual(hubPathMessages('a b', 7), '/messages?channel=a%20b&since=7', 'channel di-encode');

// Format pesan ANTAR-BANGUN: pola PERSIS perintah pemilik —
// label "[Hub — dari Pian]" + isi pesan, baris perintah baca
// transkrip channel-nya, dan perintah membalas DI HUB.
assert.strictEqual(
  hubPesanBangun('Halo semua, cek hub ya.', 'grup-produksi'),
  '[Hub — dari Pian] Halo semua, cek hub ya.\nBaca transkrip hub channel grup-produksi buat konteks lengkapnya, lalu balas DI HUB (bukan di chat ini).',
  'format antar-bangun harus persis pola pemilik');
assert.strictEqual(
  hubPesanBangun('Mulai episode baru.', hubSlugChannel('Produksi YT Katanya')),
  '[Hub — dari Pian] Mulai episode baru.\nBaca transkrip hub channel produksi-katanya buat konteks lengkapnya, lalu balas DI HUB (bukan di chat ini).',
  'antar-bangun memakai pemetaan slug yang sama dengan feed hub');
assert.ok(hubPesanBangun('', 'grup-produksi').startsWith('[Hub — dari Pian] '), 'isi kosong tetap berlabel');

// Penyamaran token: token penuh TIDAK PERNAH tampil.
{
  const token = 'mph_0123456789abcdef0123456789abcdef';
  const samar = hubTokenTersamar(token);
  assert.notStrictEqual(samar, token, 'samaran bukan token');
  assert.ok(!samar.includes('23456789abcdef0123456789abc'), 'badan token tidak bocor di samaran');
  assert.ok(samar.includes('•'), 'samaran memakai penanda titik-titik');
  assert.strictEqual(hubTokenTersamar(''), '', 'tanpa token = samaran kosong');
  assert.strictEqual(hubTokenTersamar('pendek'), '••••••••', 'token pendek tersamar penuh');
}

/* ---------- 2. Kewajiban sumber: pemasangan ---------- */
assert.ok(html.includes('id="btn-hub"'), 'index.html harus punya tombol saklar Hub di header grup');
assert.ok(html.includes('connect-src'), 'CSP harus menyebut connect-src (fetch renderer ke hub)');
assert.ok(/connect-src[^;]*https:/.test(html), 'connect-src harus mengizinkan https (alamat hub bisa dikonfigurasi)');
assert.ok(appJs.includes('function hubModeAktif('), 'app.js harus punya penilai Mode Hub per grup');
assert.ok(appJs.includes('g.hubMode === true'), 'Mode Hub hanya menyala bila bidang hubMode grup persis true (bawaan mati, grup lama tanpa bidang = mati)');
assert.ok(appJs.includes("$('#btn-hub').addEventListener('click'"), 'saklar Hub harus terikat di bind()');
assert.ok(appJs.includes('function renderHubToggle('), 'label saklar Hub harus dirender dari keadaan');
assert.ok(appJs.includes('async function hubSinkronGrup('), 'mesin sinkron hub harus ada');
assert.ok(appJs.includes('function kirimGrupHub('), 'kirim hub harus fungsi tersendiri (non-blocking)');
assert.ok(appJs.includes('setInterval(() => { hubPollTick().catch(() => {}); }, HUB_POLL_MS);'), 'polling hub ±5 detik harus terpasang di init()');
assert.ok(appJs.includes('if (!state.settings.hubUrl) state.settings.hubUrl = HUB_URL_BAWAAN;'), 'file data lama tanpa alamat hub terbaca dengan bawaan live');
assert.ok(appJs.includes('Authorization: \'Bearer \' + state.settings.hubToken'), 'token dibaca dari settings lokal, bukan dari kode');

// Cabang kirim hub mendahului mesin relay di dalam kirimGrup:
// sesudah cabang ini, relayBusy tidak pernah tersentuh untuk
// grup Mode Hub.
{
  const awal = appJs.indexOf('async function kirimGrup()');
  const cabang = appJs.indexOf('if (hubModeAktif(g)) {', awal);
  const sibuk = appJs.indexOf('relayBusy = true;', awal);
  assert.ok(awal >= 0 && cabang > awal && sibuk > cabang, 'kirimGrup harus bercabang ke hub sebelum relayBusy dinyalakan');
  assert.ok(appJs.slice(cabang, sibuk).includes('kirimGrupHub(g, text, att, kutipanComposer);'), 'cabang hub memanggil kirimGrupHub (1.0.30: + kutipan terpasang) lalu kembali');
}
// Render feed + composer bercabang ke hub sebelum jalur relay.
assert.ok(appJs.includes('if (gFeed && hubModeAktif(gFeed)) { renderHubFeed(gFeed); return; }'), 'renderGroupFeed harus bercabang ke renderHubFeed untuk grup Mode Hub');
assert.ok(appJs.includes('function renderHubFeed('), 'renderHubFeed harus ada');

// ANTAR-BANGUN (amendemen 1.0.25): kirim hub memanggil
// hubBangunkan; antar memakai jalur relay yang ada
// (sendWithRetry) dan TIDAK PERNAH memanen (tanpa waitReply
// di fungsi antar-bangun); anggota belum terkalibrasi / chat
// belum terkunci dilewati; relayBusy menahan antar-bangun.
assert.ok(appJs.includes('function hubBangunkan('), 'hubBangunkan harus ada');
assert.ok(appJs.includes('async function hubAntarBangun('), 'hubAntarBangun harus ada');
{
  const awalKirim = appJs.indexOf('function kirimGrupHub(');
  // 1.0.29: antar-bangun berjalan sesudah POST terkonfirmasi dan
  // teksnya (isiBel) = isi pesan + tautan lampiran bila ada.
  const panggil = appJs.indexOf('hubBangunkan(g, isiBel, penulisAsal);', awalKirim);
  assert.ok(awalKirim >= 0 && panggil > awalKirim, 'kirimGrupHub harus memanggil hubBangunkan dengan isi yang terkirim ke hub (1.0.30: + penulis asal balasan)');
  const awalAntar = appJs.indexOf('async function hubAntarBangun(');
  const akhirAntar = appJs.indexOf('function hubBangunkan(', awalAntar);
  const badanAntar = appJs.slice(awalAntar, akhirAntar);
  assert.ok(badanAntar.includes('Relay.sendWithRetry(wv, calib, teksBangun)'), 'antar-bangun memakai Relay.sendWithRetry yang sama dengan antar router');
  assert.ok(!badanAntar.includes('waitReply'), 'antar-bangun TIDAK boleh memanen (tanpa waitReply) — feed grup Mode Hub tetap dari hub');
  const badanBangun = appJs.slice(akhirAntar, appJs.indexOf('function renderHubFeed(', akhirAntar));
  assert.ok(badanBangun.includes('if (relayBusy) return;'), 'antar-bangun ditahan selagi ronde relay grup lain berjalan');
  assert.ok(badanBangun.includes('if (!isCalibrated(m.id)) return;'), 'anggota belum terkalibrasi dilewati diam-diam');
  assert.ok(badanBangun.includes('if (!sidikJariCalib(calibOf(m.id))) return;'), 'anggota yang chat-nya belum terkunci dilewati diam-diam');
  assert.ok(badanBangun.includes('hubPesanBangun(isiPesanTerkirim, hubSlugChannel(g.name))'), 'teks antar-bangun dibangun dari helper pola + slug channel grup itu');
}

// Token TIDAK tertanam di kode mana pun: pola token hub
// (mph_ + rangkaian panjang) absen dari app.js dan index.html.
assert.ok(!/mph_[A-Za-z0-9]{16,}/.test(appJs), 'app.js TIDAK BOLEH memuat token hub tertanam');
assert.ok(!/mph_[A-Za-z0-9]{16,}/.test(html), 'index.html TIDAK BOLEH memuat token hub tertanam');
assert.ok(!appJs.includes('.tokens-live'), 'app.js tidak boleh membaca berkas token live');

// Berkas terlindung TIDAK memuat logika hub sama sekali —
// perilaku mode lama di sana utuh secara struktural.
[relayJs, mainJs, preloadJs, storeJs].forEach((src, i) => {
  assert.ok(!src.includes('hubMode') && !src.includes('workers.dev'), 'berkas terlindung #' + i + ' tidak boleh memuat logika hub');
});

console.log('SEMUA TES HUB LOLOS: pemetaan channel (3 grup tetap persis + normalisasi + aturan slug umum + nama kosong aman); slug pengirim -> anggota aplikasi (nama depan / nama lengkap terslug / tak dikenal null); nama tampil (pian = Bos dari data aplikasi, anggota dari aplikasi, fallback senderName/slug); polling since (muat penuh urut, tambahan ekor, tumpang tindih tanpa dobel, lastId tidak mundur, pesan optimistis id negatif tidak tercampur, kosong -> lastId 0); jalur query ter-encode; format antar-bangun persis pola pemilik + slug yang sama; samaran token tidak membocorkan badan token; pemasangan (saklar per grup bawaan mati persis g.hubMode === true, cabang kirim hub sebelum relayBusy, feed/composer bercabang, polling init ±5 detik, token hanya dari settings, nol token tertanam, berkas terlindung bebas logika hub); antar-bangun (dipanggil kirimGrupHub, sendWithRetry tanpa waitReply, anggota belum terkalibrasi/belum terkunci dilewati, relayBusy menahan).');
