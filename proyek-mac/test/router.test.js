'use strict';
/*
 * Uji router agen-ke-agen (1.0.24) — headless.
 *
 * Router dibangun di atas basis 1.0.22 PERSIS (perintah pemilik:
 * "Harus bisa semua kaya 1.0.22") mengikuti DESAIN-ROUTER-AGEN.md.
 * Uji ini membuktikan:
 * 1. Helper murni router (diekstrak dari blok berpenanda di
 *    app.js, dijalankan di vm): format label pengirim untuk
 *    pesan Bos vs pesan agen, ekor konteks rantai, pindai @
 *    (satu target, tanpa target, @ diri sendiri diabaikan, nama
 *    tak dikenal diabaikan, nama depan, banyak target), dan
 *    normalisasi + kemiripan teks.
 * 2. Mesin keadaan rantai lewat helper yang sama yang dipakai
 *    mesin rantai app.js: hitung lompatan (6 berhenti), antar
 *    total (12 berhenti, fan-out terpotong kuota), umur 15
 *    menit kedaluwarsa, pengulangan >= 90% berhenti, ping-pong
 *    2 siklus berhenti, pembatalan Bos/tombol menolak antar
 *    berikutnya, idempoten, dan catatan penutup untuk tiap
 *    sebab berhenti.
 * 3. Kewajiban sumber: router MATI = perilaku 1.0.22 utuh
 *    (cabang ronde diskusi persis seperti semula dan label
 *    tidak pernah ditempel), router NYALA = diskusi tertahan
 *    dan rantai yang berjalan; saklar + tombol berhenti ada;
 *    token mesin buangan 1.0.17/1.0.18/1.0.19 + 1.0.23 absen
 *    dari app.js dan relay.js.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
const relayJs = fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');

/* ---------- 1. Helper murni dari blok berpenanda ---------- */
const start = appJs.indexOf('/*mp-router-helpers-start*/');
const end = appJs.indexOf('/*mp-router-helpers-end*/');
assert.ok(start >= 0 && end > start, 'blok helper router berpenanda harus ada di app.js');
const ctx = {};
vm.createContext(ctx);
// const di blok tidak menempel ke objek konteks vm, jadi
// ikatan blok diekspor eksplisit lewat satu baris ekor
// (pola yang sama dengan uji skrip tamu di relay.test.js).
vm.runInContext(
  appJs.slice(start, end) +
  '\n;globalThis.__router = { ROUTER_HOP_MAKS, ROUTER_ANTAR_MAKS, ROUTER_UMUR_MAKS_MS, ROUTER_MIRIP_MAKS,' +
  ' routerLabelPesan, routerEkorRantai, routerScanMentions, routerNormalisasi, routerKemiripan, routerBuatRantai,' +
  ' routerSudahDiroute, routerTandaiDiroute, routerNilaiBalasan, routerRencanaAntar, routerCatatAntar, routerBatalkan, routerCatatanTutup };',
  ctx
);
const {
  ROUTER_HOP_MAKS, ROUTER_ANTAR_MAKS, ROUTER_UMUR_MAKS_MS,
  routerLabelPesan, routerEkorRantai, routerScanMentions,
  routerNormalisasi, routerKemiripan, routerBuatRantai,
  routerSudahDiroute, routerTandaiDiroute, routerNilaiBalasan,
  routerRencanaAntar, routerCatatAntar, routerBatalkan, routerCatatanTutup
} = ctx.__router;
assert.strictEqual(ROUTER_HOP_MAKS, 6, 'batas lompatan bawaan desain = 6');
assert.strictEqual(ROUTER_ANTAR_MAKS, 12, 'batas antar total bawaan desain = 12');
assert.strictEqual(ROUTER_UMUR_MAKS_MS, 15 * 60 * 1000, 'batas umur rantai bawaan desain = 15 menit');

// Label pengirim: bentuk persis desain 1.3 untuk pesan Bos dan
// pesan agen — keduanya "[<nama grup> — dari <pengirim>]".
assert.strictEqual(
  routerLabelPesan('Grup Produksi', 'Pian', 'Halo semua, mulai ya.'),
  '[Grup Produksi — dari Pian]\nHalo semua, mulai ya.',
  'label pesan Bos harus "[Grup Produksi — dari Pian]" + isi persis');
assert.strictEqual(
  routerLabelPesan('Grup Produksi', 'Luna Maya', 'Mika, cek angkanya ya.'),
  '[Grup Produksi — dari Luna Maya]\nMika, cek angkanya ya.',
  'label pesan agen harus menyebut nama agen pengirimnya');
assert.ok(routerEkorRantai('ide thumbnail', 2).includes('lompatan 2 dari 6'), 'ekor rantai menyebut posisi lompatan');
assert.ok(routerEkorRantai('ide thumbnail', 2).includes('tanpa @ bila selesai'), 'ekor rantai menyebut aturan berhenti alami');

const MEMBERS = [
  { id: 1, name: 'Luna Maya' }, { id: 2, name: 'Ariel Tatum' }, { id: 3, name: 'Dian Sastro' },
  { id: 4, name: 'Mika Tambayong' }, { id: 5, name: 'Manohara' }
];
const namaDari = (list) => list.map((m) => m.name);

// Pindai @: satu target nama lengkap.
assert.deepStrictEqual(
  namaDari(routerScanMentions('@Mika Tambayong tolong cek QC-nya.', MEMBERS, 1)),
  ['Mika Tambayong'], 'satu target nama lengkap terdeteksi');
// Tanpa target: daftar KOSONG (bukan semua anggota — di sinilah
// pindai router berbeda dari parseMentionTargets pesan Bos).
assert.deepStrictEqual(routerScanMentions('Setuju, lanjutkan saja.', MEMBERS, 1), [], 'tanpa @ = daftar kosong, rantai berhenti alami');
// @ diri sendiri diabaikan.
assert.deepStrictEqual(routerScanMentions('@Luna Maya aku sendiri yang ngomong.', MEMBERS, 1), [], '@ pada pengirim sendiri diabaikan');
// Nama tak dikenal diabaikan.
assert.deepStrictEqual(routerScanMentions('@Budi Santoso gimana menurutmu?', MEMBERS, 1), [], 'nama di luar grup tidak pernah ter-route');
// @Bos/@Pian bukan anggota grup: tidak ter-route (lantai terbuka).
assert.deepStrictEqual(routerScanMentions('@Pian ini butuh keputusan Bos.', MEMBERS, 1), [], '@Pian tidak ter-route — bola di tangan Bos');
// Nama depan saja cukup (aturan yang sama dengan pesan Bos).
assert.deepStrictEqual(
  namaDari(routerScanMentions('@Dian, suaranya tolong dicek.', MEMBERS, 2)),
  ['Dian Sastro'], 'mention nama depan terdeteksi');
// Banyak target: fan-out mengikuti urutan grup, tanpa dobel.
assert.deepStrictEqual(
  namaDari(routerScanMentions('@Manohara dan @Ariel Tatum, bahas bareng ya. @Ariel sekali lagi.', MEMBERS, 1)),
  ['Ariel Tatum', 'Manohara'], 'banyak target terdeteksi sekali per anggota, urutan grup');

// Normalisasi + kemiripan.
assert.strictEqual(routerNormalisasi('Siap, Bos!  Akan   saya cek.'), 'siap bos akan saya cek', 'normalisasi: huruf kecil, tanda baca dibuang, spasi dirapikan');
assert.strictEqual(routerKemiripan('siap cek', 'siap cek'), 1, 'teks identik = kemiripan 1');
assert.strictEqual(routerKemiripan('', 'apa pun'), 0, 'teks kosong = kemiripan 0');
assert.ok(routerKemiripan('siap akan saya cek sekarang', 'siap akan saya cek besok') < 0.9, 'teks beda makna jelas di bawah ambang pengulangan');

/* ---------- 2. Mesin keadaan rantai ---------- */
const T0 = 1000000;

// Batas lompatan: kedalaman 1..6 boleh, ke-7 ditolak 'lompatan'.
{
  const c = routerBuatRantai('uji lompatan', T0);
  for (let d = 1; d <= 6; d++) {
    const r = routerRencanaAntar(c, d, 1, T0 + d * 1000);
    assert.ok(r.boleh, 'lompatan ke-' + d + ' harus boleh');
    c.hop = Math.max(c.hop, d);
    routerCatatAntar(c, 1, 2, T0 + d * 1000);
  }
  assert.strictEqual(c.hop, 6, 'penghitung lompatan berhenti di 6');
  const r7 = routerRencanaAntar(c, 7, 1, T0 + 7000);
  assert.ok(!r7.boleh && r7.sebab === 'lompatan', 'lompatan ke-7 ditolak dengan sebab lompatan');
}

// Batas antar total: fan-out memakan kuota per target; rencana
// terpotong ke sisa kuota; antar ke-13 ditolak 'antar-total'.
{
  const c = routerBuatRantai('uji antar total', T0);
  let r = routerRencanaAntar(c, 1, 5, T0);
  assert.ok(r.boleh && r.kuota === 5, 'fan-out pertama kuota penuh 5');
  for (let i = 0; i < 5; i++) routerCatatAntar(c, 1, 2 + (i % 3), T0 + i);
  r = routerRencanaAntar(c, 2, 5, T0 + 10);
  assert.ok(r.boleh && r.kuota === 5, 'fan-out kedua kuota penuh 5 (total 10)');
  for (let i = 0; i < 5; i++) routerCatatAntar(c, 2, 1 + (i % 4), T0 + 20 + i);
  assert.strictEqual(c.antarTotal, 10, 'antar total tercatat 10');
  r = routerRencanaAntar(c, 3, 5, T0 + 30);
  assert.ok(r.boleh && r.kuota === 2, 'fan-out ketiga terpotong ke sisa kuota 2 dari 12');
  routerCatatAntar(c, 3, 4, T0 + 31);
  routerCatatAntar(c, 3, 5, T0 + 32);
  assert.strictEqual(c.antarTotal, 12, 'antar total mentok 12');
  r = routerRencanaAntar(c, 3, 1, T0 + 33);
  assert.ok(!r.boleh && r.sebab === 'antar-total', 'antar ke-13 ditolak dengan sebab antar-total');
}

// Batas umur: tepat 15 menit masih hidup, lewat = 'umur'.
{
  const c = routerBuatRantai('uji umur', T0);
  assert.ok(routerRencanaAntar(c, 1, 1, T0 + ROUTER_UMUR_MAKS_MS).boleh, 'tepat di batas umur masih boleh');
  const r = routerRencanaAntar(c, 1, 1, T0 + ROUTER_UMUR_MAKS_MS + 1);
  assert.ok(!r.boleh && r.sebab === 'umur', 'lewat 15 menit ditolak dengan sebab umur');
}

// Pengulangan: balasan nyaris sama dengan pesan rantai terakhir
// (>= 90%) ditandai; yang beda jelas tidak.
{
  const c = routerBuatRantai('uji pengulangan', T0);
  const teksA = 'Hasil riset menunjukkan angka render naik dua kali lipat minggu ini.';
  assert.strictEqual(routerNilaiBalasan(c, 1, teksA), false, 'pesan pertama bukan pengulangan');
  const teksMirip = 'Hasil riset menunjukkan angka render turun dua kali lipat minggu ini.';
  assert.strictEqual(routerNilaiBalasan(c, 2, teksMirip), true, 'satu kata beda pada teks panjang = kemiripan >= 90% = pengulangan');
  const c2 = routerBuatRantai('uji pengulangan 2', T0);
  routerNilaiBalasan(c2, 1, teksA);
  assert.strictEqual(routerNilaiBalasan(c2, 2, 'Thumbnailnya sebaiknya pakai wajah close-up dan teks dua kata saja.'), false, 'teks yang beda jelas bukan pengulangan');
}

// Ping-pong: A->B, B->A, A->B belum; lemparan ke-4 (B->A)
// menutup siklus kedua -> terdeteksi. Pola berganti peserta
// tidak terdeteksi.
{
  const c = routerBuatRantai('uji ping-pong', T0);
  assert.strictEqual(routerCatatAntar(c, 1, 2, T0), false);
  assert.strictEqual(routerCatatAntar(c, 2, 1, T0 + 1), false);
  assert.strictEqual(routerCatatAntar(c, 1, 2, T0 + 2), false, 'satu siklus penuh belum ping-pong');
  assert.strictEqual(routerCatatAntar(c, 2, 1, T0 + 3), true, 'dua siklus penuh pasangan yang sama = ping-pong');
  const c2 = routerBuatRantai('uji bukan ping-pong', T0);
  routerCatatAntar(c2, 1, 2, T0);
  routerCatatAntar(c2, 2, 3, T0 + 1);
  routerCatatAntar(c2, 3, 1, T0 + 2);
  assert.strictEqual(routerCatatAntar(c2, 1, 2, T0 + 3), false, 'peserta ketiga ikut campur = bukan ping-pong');
}

// Pembatalan: sesudah routerBatalkan, rencana antar selalu
// ditolak 'dibatalkan' — jalan yang dipakai pesan Bos maupun
// tombol berhenti (keduanya memanggil batalkanRantaiAktif).
{
  const c = routerBuatRantai('uji batal', T0);
  assert.ok(routerRencanaAntar(c, 1, 1, T0).boleh, 'sebelum batal, antar boleh');
  routerBatalkan(c, 'bos');
  const r = routerRencanaAntar(c, 1, 1, T0 + 1);
  assert.ok(!r.boleh && r.sebab === 'dibatalkan', 'sesudah dibatalkan, antar ditolak');
  assert.strictEqual(c.sebabBatal, 'bos', 'sebab batal tercatat di rantai');
}

// Idempoten: teks yang sama dari anggota yang sama tidak
// dirouting dua kali; anggota lain dengan teks sama tetap beda.
{
  const c = routerBuatRantai('uji idempoten', T0);
  assert.strictEqual(routerSudahDiroute(c, 2, 'Siap, aku kerjakan.'), false, 'belum pernah dirouting');
  routerTandaiDiroute(c, 2, 'Siap, aku kerjakan.');
  assert.strictEqual(routerSudahDiroute(c, 2, 'Siap, aku kerjakan.'), true, 'sudah ditandai = tidak dirouting ulang');
  assert.strictEqual(routerSudahDiroute(c, 3, 'Siap, aku kerjakan.'), false, 'anggota lain = kunci berbeda');
}

// Catatan penutup: tiap sebab berhenti punya catatannya
// sendiri yang menyebut sebabnya — tidak ada rantai yang
// berhenti diam-diam.
{
  const c = routerBuatRantai('uji catatan', T0);
  c.antarTotal = 3; c.hop = 2;
  const sebabList = ['selesai', 'lompatan', 'antar-total', 'umur', 'pengulangan', 'ping-pong', 'bos', 'stop'];
  const catatan = sebabList.map((s) => routerCatatanTutup(s, c));
  catatan.forEach((t, i) => {
    assert.ok(typeof t === 'string' && t.includes('Rantai'), 'catatan sebab ' + sebabList[i] + ' harus ada dan menyebut rantai');
  });
  assert.strictEqual(new Set(catatan).size, sebabList.length, 'tiap sebab punya catatan yang berbeda');
  assert.ok(routerCatatanTutup('selesai', c).includes('tidak ada @ baru'), 'catatan selesai menyebut tidak ada @ baru');
  assert.ok(routerCatatanTutup('lompatan', c).includes('6 lompatan'), 'catatan lompatan menyebut batasnya');
  assert.ok(routerCatatanTutup('antar-total', c).includes('12 antar'), 'catatan antar-total menyebut batasnya');
  assert.ok(routerCatatanTutup('umur', c).includes('15 menit'), 'catatan umur menyebut batasnya');
  assert.ok(routerCatatanTutup('pengulangan', c).includes('pengulangan'), 'catatan pengulangan menyebut sebabnya');
  assert.ok(routerCatatanTutup('ping-pong', c).includes('ping-pong'), 'catatan ping-pong menyebut sebabnya');
  assert.ok(routerCatatanTutup('bos', c).includes('Bos'), 'catatan bos menyebut Bos');
  assert.ok(routerCatatanTutup('stop', c).includes('Hentikan rantai'), 'catatan stop menyebut tombolnya');
}

/* ---------- 3. Kewajiban sumber: pemasangan di app.js ---------- */
assert.ok(appJs.includes('function routerAktif('), 'app.js harus punya penilai saklar router per grup');
assert.ok(appJs.includes('g.routerOn === true'), 'router hanya menyala bila bidang routerOn grup persis true (bawaan mati, grup lama tanpa bidang = mati)');
assert.ok(appJs.includes('async function jalankanRantaiRouter('), 'app.js harus punya mesin rantai router');
assert.ok(appJs.includes('async function antarRantaiKeAnggota('), 'antar rantai harus fungsi tersendiri yang menunggangi jalur relay terbukti');
assert.ok(appJs.includes('Relay.sendWithRetry(wv, calib, teksAntar)'), 'antar rantai memakai Relay.sendWithRetry yang sama dengan ronde utama/diskusi');
assert.ok(appJs.includes('routerLabelPesan(g.name, item.dari.name, item.teks)'), 'antar rantai dibungkus label pengirim agen pengirimnya');
assert.ok(appJs.includes('routerEkorRantai(judul, item.kedalaman)'), 'antar rantai membawa ekor konteks rantai');
assert.ok(appJs.includes('await jalankanRantaiRouter(g, allMembers, repliesByMember, round, text)'), 'mesin rantai harus menerima SELURUH anggota grup (pola mulai desain 1.5: Bos men-@ satu anggota, balasannya men-@ anggota lain di luar sasaran ronde)');

// Label pesan Bos HANYA saat router menyala; mati = teks persis.
assert.ok(
  appJs.includes("const antarText = routerAktif(g) ? routerLabelPesan(g.name, 'Pian', relayText) : relayText;"),
  'teks antar ronde utama: berlabel hanya bila router grup menyala, selain itu relayText persis 1.0.22');

// Router NYALA menahan ronde diskusi; MATI memanggilnya persis
// seperti 1.0.22 (syarat + urutan cabang tidak berubah).
const iRouterSite = appJs.indexOf('await jalankanRantaiRouter(');
const iDiskusiSite = appJs.indexOf('await jalankanRondeDiskusi(');
assert.ok(iRouterSite >= 0 && iDiskusiSite > iRouterSite, 'di titik sesudah ronde utama, cabang router harus mendahului cabang diskusi');
const situsCabang = appJs.slice(appJs.lastIndexOf('if (routerAktif(g))', iRouterSite), iDiskusiSite);
assert.ok(situsCabang.includes('} else if (members.length > 1 && terjawab >= 2) {'), 'cabang diskusi 1.0.22 (members.length > 1 && terjawab >= 2) harus utuh sebagai else-if sesudah cabang router');
assert.ok(appJs.includes('async function jalankanRondeDiskusi('), 'fungsi ronde diskusi lama tetap ada untuk grup tanpa router');

// Pengaman terpasang di mesin rantai: jeda antar, catatan
// antar + penutup, tombol berhenti, pembatalan Bos + STOP.
assert.ok(appJs.includes('function batalkanRantaiAktif('), 'pembatal rantai harus ada');
assert.ok(appJs.includes("batalkanRantaiAktif(stopPolos ? 'stop' : 'bos')"), 'kirimGrup harus membatalkan rantai aktif saat Bos mengirim (STOP = sebab stop)');
assert.ok(appJs.includes("text.trim().toUpperCase() === 'STOP'"), 'mengetik persis STOP harus dikenali sebagai perintah berhenti');
assert.ok(appJs.includes('routerCatatanTutup(sebabTutup, chain)'), 'penutupan rantai harus menulis catatan sebabnya ke feed');
assert.ok(appJs.includes('1500 - (Date.now() - chain.antarTerakhirPada)'), 'jeda global >= 1,5 detik antar antar harus terpasang');
assert.ok(appJs.includes('4000 - (Date.now() - (chain.antarKeAkun[target.id] || 0))'), 'jeda >= 4 detik antar antar ke akun yang sama harus terpasang');
assert.ok(appJs.includes("msg.rantai ? '<span class=\"msg-verified\">· balasan rantai</span>' : ''") || appJs.includes('msg.rantai ?'), 'balasan rantai harus bertanda di feed');

// Saklar + tombol di HTML dan ikatannya.
assert.ok(html.includes('id="btn-router"'), 'index.html harus punya tombol saklar router di header grup');
assert.ok(html.includes('id="btn-stop-rantai"'), 'index.html harus punya tombol ⏹ Hentikan rantai');
assert.ok(html.includes('⏹ Hentikan rantai'), 'tombol berhenti harus berlabel persis "⏹ Hentikan rantai" (desain 9)');
assert.ok(appJs.includes("$('#btn-router').addEventListener('click'"), 'saklar router harus terikat di bind()');
assert.ok(appJs.includes("$('#btn-stop-rantai').addEventListener('click'"), 'tombol berhenti harus terikat di bind()');
assert.ok(appJs.includes("batalkanRantaiAktif('stop')"), 'tombol berhenti harus membatalkan rantai dengan sebab stop');
assert.ok(appJs.includes('function renderRouterToggle('), 'label saklar + visibilitas tombol berhenti harus dirender dari keadaan');

// Token mesin buangan TIDAK boleh hidup lagi: klik-nama
// 1.0.18/1.0.19, gerbang 1.0.17, parkir + antrean 1.0.23.
['klikBukaPercakapan', 'mp-kliknama', 'mp-klikrect', 'conversationEntryRectScript', 'keadaanDaftarSnapshot', 'pulihkanKeadaan', 'panelStrict', 'parkirKeChatTerkunci', 'antreanRonde', 'parkirKlikScript'].forEach((tok) => {
  assert.ok(!appJs.includes(tok), 'app.js TIDAK BOLEH memuat token buangan: ' + tok);
  assert.ok(!relayJs.includes(tok), 'relay.js TIDAK BOLEH memuat token buangan: ' + tok);
});

console.log('SEMUA TES ROUTER LOLOS: label pengirim Bos vs agen persis desain 1.3 + ekor konteks rantai; pindai @ router (satu/banyak target, nama depan, tanpa target = kosong, @ diri sendiri + nama tak dikenal + @Pian diabaikan); mesin keadaan rantai (lompatan berhenti di 6, antar total berhenti di 12 dengan fan-out terpotong kuota, umur 15 menit, pengulangan >= 90%, ping-pong 2 siklus, pembatalan menolak antar berikutnya, idempoten per anggota+teks, catatan penutup berbeda untuk 8 sebab); pemasangan app.js (label hanya saat router nyala, diskusi tertahan saat nyala dan utuh persis 1.0.22 saat mati, jeda 1,5/4 detik, saklar per grup + tombol ⏹ terikat, token buangan 1.0.17–1.0.19 + 1.0.23 absen).');
