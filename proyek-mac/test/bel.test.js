'use strict';
/*
 * Uji BEL OTOMATIS antar-anggota (1.0.26) — headless.
 *
 * Perintah pemilik (2026-12-04 19:57–19:58): "Pas di @ di
 * grup mereka langsung nyaut" — bel pintu harus bunyi juga
 * buat omongan anggota di hub, bukan cuma kiriman pemilik.
 * Versi ini ADITIF di atas 1.0.25: deteksi mention murni
 * (hubDeteksiBel) + formatter bel (hubPesanBel) hidup di
 * blok helper hub yang sama; mesinnya (hubProsesBel +
 * hubBelPompa) menunggangi hubSinkronGrup/hubPollTick dan
 * jalur antar yang sudah ada (hubAntarBangun). Uji ini
 * membuktikan:
 * 1. Deteksi: pesan anggota ber-mention -> sasaran bel yang
 *    benar (banyak mention, dobel tetap satu, slug nama
 *    lengkap, slug tak dikenal diabaikan); pemetaan slug
 *    pengirim -> nama tampil di label bel persis pola;
 *    idempoten (id sudah diproses -> tidak membel lagi);
 *    pesan pian -> BUKAN bel (jalurnya antar-bangun lama);
 *    tanpa mention -> tidak membel; @pian/@manohara/diri
 *    sendiri tidak pernah dibel; pengirim manohara BOLEH
 *    membel anggota lain (skenario lapangan).
 * 2. Regresi formatter: hubPesanBangun 1.0.25 tetap persis
 *    (kini mendelegasikan ke hubPesanBel('Pian', …)).
 * 3. Kewajiban sumber mesin bel: tersambung ke sinkron +
 *    polling, idempoten persisten di g.hubBelIds + save(),
 *    muat awal hanya menandai (lastIdSebelum > 0 syarat
 *    bunyi), pompa antre menghormati relayBusy + jeda,
 *    antar lewat hubAntarBangun TANPA waitReply, anggota
 *    belum terkalibrasi/belum terkunci dilewati; berkas
 *    terlindung tetap bebas logika hub/bel.
 * 4. SCROLL FEED HUB (amendemen bug, masuk build yang
 *    sama): keputusan murni hubKeputusanScroll — dekat
 *    dasar/paksa/render pertama -> 'bawah'; di atas + pesan
 *    baru -> 'tahan' (+ pil); di atas + tanpa pesan baru ->
 *    'tetap'. Kewajiban sumber: renderHubFeed mengukur
 *    metrik sebelum render dan menerapkan keputusan, pil
 *    ada di HTML + CSS + terikat (klik + scroll), kiriman
 *    sendiri menandai paksaBawah, jalur relay menyembunyi-
 *    kan pil.
 * 5. ATURAN @ ANTAR-BANGUN (amendemen 2, masuk build yang
 *    sama): hubSasaranBangun — pesan Pian ber-mention ->
 *    HANYA anggota yang disebut yang dibangunkan; tanpa
 *    mention -> semua anggota (perilaku 1.0.25); mention
 *    @manohara diabaikan sebagai sasaran tapi tetap
 *    mengunci mode sasaran (tidak jatuh ke siaran).
 * 6. PAGING RIWAYAT HUB (amendemen 3, masuk build yang
 *    sama): hub mati 500 "Too many subrequests" untuk
 *    jendela ±50+ pesan (mention diambil per pesan; kode
 *    hub tidak diubah). Logika murni jadwal probe since
 *    (naik dua kali lipat) + penyempitan biner; kewajiban
 *    sumber: sinkron awal lewat hubMuatRiwayatAwal (ambil
 *    penuh dulu, fallback paging ekor, tanda
 *    riwayatTerpotong), kartu catatan jujur di feed.
 * 7. KONFIRMASI KOSONG (1.0.27): detektor murni
 *    hubKonfirmasiKosong — "Siap @luna" dkk. tidak pernah
 *    membel/membangunkan (obat loop konfirmasi lapangan
 *    1.0.26); pesan berisi tetap membel; kewajiban sumber
 *    di hubDeteksiBel + hubBangunkan.
 * 8. @ALL (1.0.27): hubAdaMentionAll (token persis 'all'/
 *    'semua'; "@allow" tidak kena) — anggota -> semua
 *    anggota lain, Pian -> semua anggota grup, entri
 *    "all — semua anggota" di saran mention composer.
 * 9. PANEL LEBIH LEBAR (1.0.27): panelLebarMaks =
 *    min(1100, 55% lebar jendela), minimum tetap 260;
 *    panelKlemLebar menghormati nilai tersimpan lama di
 *    rentang baru; seretan + pembaca tersimpan memakainya.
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
  '\n;globalThis.__bel = { hubPesanBangun, hubPesanBel, hubSlugAnggota, hubDeteksiBel, hubNamaTampil, hubKeputusanScroll, hubSinceProbeBerikut, hubSinceSempit, hubProbeSempitSelesai, hubKonfirmasiKosong, hubAdaMentionAll, HUB_BEL_JEDA_GLOBAL_MS, HUB_BEL_JEDA_AKUN_MS, HUB_SCROLL_AMBANG_PX };',
  ctx
);
const {
  hubPesanBangun, hubPesanBel, hubSlugAnggota, hubDeteksiBel, hubNamaTampil, hubKeputusanScroll,
  hubSinceProbeBerikut, hubSinceSempit, hubProbeSempitSelesai, hubKonfirmasiKosong, hubAdaMentionAll,
  HUB_BEL_JEDA_GLOBAL_MS, HUB_BEL_JEDA_AKUN_MS, HUB_SCROLL_AMBANG_PX
} = ctx.__bel;

const MEMBERS = [
  { id: 1, name: 'Luna Maya' }, { id: 2, name: 'Ariel Tatum' }, { id: 3, name: 'Dian Sastro' },
  { id: 4, name: 'Mika Tambayong' }, { id: 5, name: 'Manohara' }
];
// Array hasil fungsi vm dibawa ke realm host dulu (nama saja)
// supaya perbandingan tidak tersandung prototipe realm.
const namaSasaran = (msg, sudah) => Array.from(hubDeteksiBel(msg, MEMBERS, sudah || []), (m) => m.name);

// Jeda bel = angka jeda antar rantai yang sudah terbukti.
assert.strictEqual(HUB_BEL_JEDA_GLOBAL_MS, 1500, 'jeda global antar-bel 1,5 detik');
assert.strictEqual(HUB_BEL_JEDA_AKUN_MS, 4000, 'jeda per akun antar-bel 4 detik');

// Slug anggota dari nama tampil.
assert.strictEqual(hubSlugAnggota({ name: 'Luna Maya' }), 'luna');
assert.strictEqual(hubSlugAnggota({ name: 'Manohara' }), 'manohara');
assert.strictEqual(hubSlugAnggota({ name: 'Dian Sastro' }), 'dian');
assert.strictEqual(hubSlugAnggota({}), '');
assert.strictEqual(hubSlugAnggota(null), '');

// Deteksi dasar: satu mention eksplisit -> satu sasaran.
assert.deepStrictEqual(
  namaSasaran({ id: 30, sender: 'luna', body: '@mika tolong tantangin angka ini' }),
  ['Mika Tambayong'], 'mention @mika dari Luna membel Mika');

// Banyak mention: semua disebut kena, disebut dobel tetap satu.
assert.deepStrictEqual(
  namaSasaran({ id: 31, sender: 'luna', body: '@mika @ariel @mika gimana menurut kalian?' }),
  ['Mika Tambayong', 'Ariel Tatum'], 'dobel mention tetap maks 1 bel per anggota per pesan');

// Mention slug nama lengkap terslug juga kena.
assert.deepStrictEqual(
  namaSasaran({ id: 32, sender: 'ariel', body: '@mika-tambayong cek dong' }),
  ['Mika Tambayong'], 'slug nama lengkap ikut dikenali');

// Slug tak dikenal diabaikan; campuran dikenal+asing -> yang dikenal saja.
assert.deepStrictEqual(
  namaSasaran({ id: 33, sender: 'luna', body: '@budi @dian tolong' }),
  ['Dian Sastro'], 'slug asing tidak membel siapa-siapa');

// Tanpa mention -> tidak membel siapa-siapa.
assert.deepStrictEqual(
  namaSasaran({ id: 34, sender: 'luna', body: 'angka singkong naik 214% ya' }),
  [], 'pesan tanpa mention tidak membel');

// Pesan PIAN bukan bel — jalurnya antar-bangun 1.0.25.
assert.deepStrictEqual(
  namaSasaran({ id: 35, sender: 'pian', body: '@luna @mika cek hub' }),
  [], 'pesan pian tidak memicu bel-anggota walau ber-mention');

// Idempoten: id yang sudah diproses tidak pernah membel dua kali.
assert.deepStrictEqual(
  namaSasaran({ id: 30, sender: 'luna', body: '@mika tolong tantangin angka ini' }, [30]),
  [], 'pesan yang sama tidak membel dua kali');
assert.deepStrictEqual(
  namaSasaran({ id: 36, sender: 'luna', body: '@mika lagi' }, [30, 35]),
  ['Mika Tambayong'], 'id lain tetap membel walau daftar sudahDibel terisi');

// Sasaran terlarang: @pian, @manohara, dan diri sendiri.
assert.deepStrictEqual(
  namaSasaran({ id: 37, sender: 'luna', body: '@pian lapor beb' }),
  [], '@pian tidak dibel (pemilik tidak punya chat relay)');
assert.deepStrictEqual(
  namaSasaran({ id: 38, sender: 'luna', body: '@manohara menurutmu gimana?' }),
  [], '@manohara tidak dibel (akun pemilik sendiri di aplikasi ini)');
assert.deepStrictEqual(
  namaSasaran({ id: 39, sender: 'mika', body: '@mika catatan buatku sendiri' }),
  [], 'menyebut diri sendiri tidak membel diri sendiri');

// Skenario lapangan: Manohara menantang Luna di hub -> Luna DIBEL.
assert.deepStrictEqual(
  namaSasaran({ id: 40, sender: 'manohara', body: '@luna angka singkong +214% itu dari mana aja sumbernya?' }),
  ['Luna Maya'], 'pengirim manohara boleh membel anggota lain');

// Pesan cacat tidak membel dan tidak melempar.
assert.deepStrictEqual(namaSasaran(null), [], 'pesan null aman');
assert.deepStrictEqual(namaSasaran({ sender: 'luna', body: '@mika' }), [], 'tanpa id numerik tidak membel');
assert.deepStrictEqual(namaSasaran({ id: -3, sender: 'luna', body: '@mika' }), [], 'id negatif (optimistis lokal) tidak membel');
assert.deepStrictEqual(namaSasaran({ id: 41, sender: 'luna' }), [], 'tanpa badan pesan tidak membel');

/* ---------- 2. Formatter bel + regresi antar-bangun ---------- */
// Label bel = nama tampil pengirim (slug -> akun aplikasi),
// isi = pesan anggota itu persis, ekor = perintah pola sama.
{
  const msg = { id: 30, sender: 'luna', senderName: 'Luna Maya', body: '@mika tolong tantangin angka ini' };
  const nama = hubNamaTampil(msg, MEMBERS, 'Pian');
  assert.strictEqual(nama, 'Luna Maya', 'slug pengirim dipetakan ke nama tampil aplikasi');
  assert.strictEqual(
    hubPesanBel(nama, msg.body, 'grup-produksi'),
    '[Hub — dari Luna Maya] @mika tolong tantangin angka ini\nBaca transkrip hub channel grup-produksi buat konteks lengkapnya, lalu balas DI HUB (bukan di chat ini).',
    'format bel harus persis pola antar-bangun dengan label pengirim anggota');
}
// Regresi 1.0.25: antar-bangun Pian tidak berubah satu huruf pun.
assert.strictEqual(
  hubPesanBangun('Halo semua, cek hub ya.', 'grup-produksi'),
  '[Hub — dari Pian] Halo semua, cek hub ya.\nBaca transkrip hub channel grup-produksi buat konteks lengkapnya, lalu balas DI HUB (bukan di chat ini).',
  'hubPesanBangun 1.0.25 tetap persis sesudah delegasi ke hubPesanBel');
assert.strictEqual(
  hubPesanBel('Pian', 'Halo semua, cek hub ya.', 'grup-produksi'),
  hubPesanBangun('Halo semua, cek hub ya.', 'grup-produksi'),
  'satu formatter untuk bel dan antar-bangun');

/* ---------- 3. Kewajiban sumber: mesin bel ---------- */
assert.ok(appJs.includes('function hubProsesBel('), 'hubProsesBel harus ada');
assert.ok(appJs.includes('async function hubBelPompa('), 'hubBelPompa harus ada');
assert.ok(appJs.includes('const hubBelAntrean = [];'), 'antrean bel harus ada');

// Tersambung ke sinkron: pesan baru diproses; bunyi hanya
// pada sinkron tambahan, muat awal (lastIdSebelum = 0) hanya
// menandai.
{
  const awal = appJs.indexOf('async function hubSinkronGrup(');
  const akhir = appJs.indexOf('async function hubPollTick(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes('const lastIdSebelum = feed.lastId;'), 'sinkron harus mengingat lastId sebelum gabung');
  assert.ok(badan.includes('hubProsesBel(g, pesanBaru, lastIdSebelum > 0);'), 'sinkron memanggil hubProsesBel; muat awal tidak membunyikan bel');
  assert.ok(badan.includes('m.id > lastIdSebelum'), 'hanya pesan sesudah lastId lama yang dianggap baru');
}
// Polling mencoba lagi antrean yang tertahan.
{
  const awal = appJs.indexOf('async function hubPollTick(');
  const akhir = appJs.indexOf('function kirimGrupHub(', awal);
  assert.ok(appJs.slice(awal, akhir).includes('hubBelPompa()'), 'hubPollTick harus memanggil hubBelPompa untuk antrean tertahan');
}
// Idempoten persisten: catatan id di objek grup + save().
{
  const awal = appJs.indexOf('function hubProsesBel(');
  const akhir = appJs.indexOf('function renderHubFeed(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes('g.hubBelIds'), 'id pesan yang sudah diproses dicatat di objek grup (persisten di file data)');
  assert.ok(badan.includes('save();'), 'catatan idempoten disimpan lewat save()');
  assert.ok(badan.includes('hubDeteksiBel(msg, state.members, g.hubBelIds, asal)'), 'deteksi memakai catatan idempoten grup itu (1.0.30: + pesan asal untuk bel balasan)');
  assert.ok(badan.includes('hubPesanBel(hubNamaTampil(msg, state.members, state.owner.name), msg.body + hubTeksLampiran(msg.attachment), slugChannel)'), 'teks bel dibangun dari nama tampil pengirim + isi pesan (+ tautan lampiran, 1.0.29) + slug channel grup');
  assert.ok(badan.includes('g.memberIds.indexOf(m.id) < 0'), 'bel hanya untuk anggota grup itu');
  assert.ok(badan.includes('if (!isCalibrated(m.id)) continue;'), 'anggota belum terkalibrasi dilewati diam-diam');
  assert.ok(badan.includes('if (!sidikJariCalib(calibOf(m.id))) continue;'), 'anggota yang chat-nya belum terkunci dilewati diam-diam');
}
// Pompa: antre, jeda global + per akun, tahan saat relayBusy,
// antar lewat hubAntarBangun dan TANPA panen sama sekali.
{
  const awal = appJs.indexOf('async function hubBelPompa(');
  const akhir = appJs.indexOf('function hubProsesBel(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes('if (relayBusy) break;'), 'pompa berhenti (antre) selagi ronde relay grup lain berjalan');
  assert.ok(badan.includes('HUB_BEL_JEDA_GLOBAL_MS') && badan.includes('HUB_BEL_JEDA_AKUN_MS'), 'pompa memakai jeda global + per akun');
  assert.ok(badan.includes('hubAntarBangun(item.m, item.teks)'), 'bel diantar lewat jalur hubAntarBangun yang sama dengan antar-bangun');
  assert.ok(!badan.includes('waitReply'), 'bel TIDAK boleh memanen — feed tetap 100% dari hub');
  assert.ok(!badan.includes('hubMinta('), 'bel TIDAK PERNAH ditulis ke hub oleh aplikasi (anti-loop)');
}
// Mesin bel tidak menyentuh jalur kirim pemilik: antar-bangun
// tetap dipanggil kirimGrupHub (1.0.29: teksnya isiBel = isi
// pesan + tautan lampiran, dipanggil sesudah POST hub).
assert.ok(appJs.includes('hubBangunkan(g, isiBel, penulisAsal);'), 'antar-bangun kiriman Pian tetap utuh (1.0.30: + penulis asal balasan)');

// Berkas terlindung tetap bebas logika hub/bel.
[relayJs, mainJs, preloadJs, storeJs].forEach((src, i) => {
  assert.ok(!src.includes('hubDeteksiBel') && !src.includes('hubBel') && !src.includes('hubMode'), 'berkas terlindung #' + i + ' tidak boleh memuat logika bel/hub');
});

/* ---------- 4. Scroll feed hub (amendemen bug) ---------- */
// Keputusan murni: metrik {scrollTop, scrollHeight,
// clientHeight} SEBELUM render + adaPesanBaru + paksaBawah.
assert.strictEqual(HUB_SCROLL_AMBANG_PX, 120, 'ambang dekat dasar = ±120px');
const METRIK_BAWAH = { scrollTop: 880, scrollHeight: 1000, clientHeight: 120 }; // sisa 0
const METRIK_AMBANG = { scrollTop: 760, scrollHeight: 1000, clientHeight: 120 }; // sisa tepat 120
const METRIK_ATAS = { scrollTop: 100, scrollHeight: 1000, clientHeight: 120 }; // sisa 780
assert.strictEqual(hubKeputusanScroll(METRIK_BAWAH, true, false), 'bawah', 'menempel di dasar -> ikut ke bawah walau ada pesan baru');
assert.strictEqual(hubKeputusanScroll(METRIK_BAWAH, false, false), 'bawah', 'menempel di dasar -> ikut ke bawah');
assert.strictEqual(hubKeputusanScroll(METRIK_AMBANG, true, false), 'bawah', 'sisa tepat ambang masih dianggap dekat dasar');
assert.strictEqual(hubKeputusanScroll(METRIK_ATAS, true, false), 'tahan', 'sedang di atas + pesan baru -> tahan posisi + pil');
assert.strictEqual(hubKeputusanScroll(METRIK_ATAS, false, false), 'tetap', 'sedang di atas + tanpa pesan baru -> posisi dipertahankan, pil tidak berubah');
assert.strictEqual(hubKeputusanScroll(METRIK_ATAS, false, true), 'bawah', 'paksaBawah (kiriman sendiri) selalu melompat ke bawah');
assert.strictEqual(hubKeputusanScroll(METRIK_ATAS, true, true), 'bawah', 'paksaBawah menang atas posisi di atas');
assert.strictEqual(hubKeputusanScroll(null, true, false), 'bawah', 'render pertama / grup berganti (tanpa metrik) -> ke bawah');
assert.strictEqual(hubKeputusanScroll(null, false, false), 'bawah', 'tanpa metrik selalu ke bawah');

// Kewajiban sumber: renderHubFeed mengukur sebelum render
// dan menerapkan keputusan; pil terpasang + terikat.
{
  const awal = appJs.indexOf('function renderHubFeed(');
  const akhir = appJs.indexOf('function renderHubToggle(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes('const sebelum = grupSama'), 'renderHubFeed menangkap metrik scroll sebelum render');
  assert.ok(badan.includes('hubKeputusanScroll(sebelum, adaBaru, paksa)'), 'renderHubFeed menerapkan keputusan scroll murni');
  assert.ok(badan.includes("if (putusan === 'bawah')"), 'keputusan bawah -> lompat + pil hilang');
  assert.ok(badan.includes('feedEl.scrollTop = sebelum.scrollTop;'), 'keputusan tahan/tetap -> posisi dikembalikan persis');
  assert.ok(badan.includes("if (putusan === 'tahan') hubTampilkanPilBaru();"), 'keputusan tahan -> pil pesan baru tampil');
  assert.ok(badan.indexOf('const sebelum') < badan.indexOf("feedEl.innerHTML = '';"), 'metrik diukur SEBELUM isi feed diganti');
}
assert.ok(html.includes('id="btn-pesan-baru"'), 'index.html harus punya pil pesan baru');
assert.ok(html.includes('Pesan baru ↓'), 'pil berlabel "Pesan baru ↓"');
assert.ok(css.includes('#btn-pesan-baru'), 'styles.css harus menggaya pil pesan baru');
assert.ok(appJs.includes("$('#btn-pesan-baru').addEventListener('click'"), 'klik pil harus terikat di bind()');
assert.ok(appJs.includes("$('#grup-feed').addEventListener('scroll'"), 'pendengar scroll feed harus terikat (pil hilang saat user scroll ke dasar sendiri)');
assert.ok(appJs.includes('feed.paksaBawah = true;'), 'kiriman sendiri menandai paksaBawah di kirimGrupHub');
{
  const awal = appJs.indexOf('function renderGroupFeed()');
  const cabang = appJs.indexOf("feed.innerHTML = '';", awal);
  assert.ok(appJs.slice(awal, cabang).includes('hubSembunyikanPilBaru();'), 'jalur render relay menyembunyikan pil hub');
}

/* ---------- 5. Aturan @ antar-bangun (amendemen 2) ---------- */
// hubSasaranBangun memakai parser routerScanMentions dari
// blok router — muat dua blok berpenanda ke satu konteks.
{
  const rStart = appJs.indexOf('/*mp-router-helpers-start*/');
  const rEnd = appJs.indexOf('/*mp-router-helpers-end*/');
  assert.ok(rStart >= 0 && rEnd > rStart, 'blok helper router berpenanda harus ada di app.js');
  const ctx2 = {};
  vm.createContext(ctx2);
  vm.runInContext(
    appJs.slice(rStart, rEnd) + '\n' + appJs.slice(start, end) +
    '\n;globalThis.__sasaran = { hubSasaranBangun };',
    ctx2
  );
  const { hubSasaranBangun } = ctx2.__sasaran;
  const nama = (isi) => Array.from(hubSasaranBangun(isi, MEMBERS), (m) => m.name);
  const SEMUA = ['Luna Maya', 'Ariel Tatum', 'Dian Sastro', 'Mika Tambayong', 'Manohara'];

  // Tanpa mention -> semua anggota grup, persis 1.0.25.
  assert.deepStrictEqual(nama('Halo semua, kita mulai episode baru ya'), SEMUA, 'tanpa mention -> antar-bangun ke semua anggota');
  assert.deepStrictEqual(nama(''), SEMUA, 'pesan kosong -> semua anggota');
  assert.deepStrictEqual(nama('@budi orang asing tolong'), SEMUA, '@ yang tidak cocok ke anggota mana pun bukan mention -> semua anggota');

  // Ber-mention -> HANYA yang disebut.
  assert.deepStrictEqual(nama('@Luna cek angka ini dong'), ['Luna Maya'], '@nama depan -> hanya anggota itu');
  assert.deepStrictEqual(nama('@Luna Maya cek angka ini dong'), ['Luna Maya'], '@nama lengkap -> hanya anggota itu');
  assert.deepStrictEqual(nama('@mika dan @dian tolong siap-siap'), ['Dian Sastro', 'Mika Tambayong'], 'dua mention -> dua sasaran (urutan daftar anggota)');
  assert.deepStrictEqual(nama('tolong ya @ariel'), ['Ariel Tatum'], 'mention di tengah/akhir kalimat tetap tertangkap');

  // @manohara diabaikan sebagai sasaran bel (akun sisi
  // pemilik), tapi pesannya tetap ber-mention: tidak jatuh
  // ke siaran semua anggota.
  assert.deepStrictEqual(nama('@manohara kerjakan ini'), [], 'hanya @manohara -> tidak ada bel anggota');
  assert.deepStrictEqual(nama('@luna @manohara diskusi berdua'), ['Luna Maya'], '@manohara diabaikan, @luna tetap dibel');

  // @all (1.0.27): semua anggota grup — efek sama seperti
  // tanpa mention, dan menimpa mention nama lain.
  assert.deepStrictEqual(nama('@all rapat sekarang, kita mulai episode baru'), SEMUA, '@all -> semua anggota grup');
  assert.deepStrictEqual(nama('@semua tolong siap-siap'), SEMUA, '@semua -> semua anggota grup');
  assert.deepStrictEqual(nama('eh @luna, sekalian @all juga dengerin'), SEMUA, '@all di tengah kalimat menimpa sasaran mention biasa');
  // BUKAN @all: "@allow" token berbeda — tidak memicu mode
  // semua; mention lain tetap berlaku seperti biasa.
  assert.deepStrictEqual(nama('@allow @manohara cek'), [], '"@allow" bukan @all: @manohara tetap diabaikan, tidak jatuh ke siaran');
  assert.deepStrictEqual(nama('@allow @luna cek'), ['Luna Maya'], '"@allow" diabaikan, @luna tetap dibel sendiri');

  // Kewajiban sumber: hubBangunkan memakai hubSasaranBangun.
  const awalB = appJs.indexOf('function hubBangunkan(');
  const akhirB = appJs.indexOf('async function hubBelPompa(', awalB);
  const badanB = appJs.slice(awalB, akhirB);
  assert.ok(badanB.includes('hubSasaranBangun(isiPesanTerkirim, anggotaGrup, penulisAsal || null)'), 'hubBangunkan harus menentukan sasaran lewat hubSasaranBangun (1.0.30: + penulis asal)');
  assert.ok(badanB.includes('if (relayBusy) return;'), 'penahan relayBusy antar-bangun tetap utuh');
}

/* ---------- 6. Paging riwayat hub (amendemen 3) ---------- */
// Jadwal probe since: mulai 16, dua kali lipat tiap gagal.
{
  const urutan = [];
  let s = 0;
  for (let i = 0; i < 6; i++) { s = hubSinceProbeBerikut(s); urutan.push(s); }
  assert.deepStrictEqual(Array.from(urutan), [16, 32, 64, 128, 256, 512], 'probe since naik eksponensial dari 16');
  assert.strictEqual(hubSinceProbeBerikut(0), 16, 'probe pertama = 16');
  assert.strictEqual(hubSinceProbeBerikut(48), 96, 'probe berikutnya selalu dua kali lipat');
}
// Penyempitan biner di antara probe gagal dan yang lolos.
assert.strictEqual(hubSinceSempit(0, 32), 16, 'tengah jendela [0,32) = 16');
assert.strictEqual(hubSinceSempit(16, 32), 24, 'tengah jendela [16,32) = 24');
assert.strictEqual(hubSinceSempit(24, 32), 28, 'tengah jendela [24,32) = 28');
assert.strictEqual(hubProbeSempitSelesai(16, 32), false, 'jendela lebar belum selesai');
assert.strictEqual(hubProbeSempitSelesai(31, 32), true, 'jendela <= 1 selesai — ekor maksimal');
assert.strictEqual(hubProbeSempitSelesai(0, 1), true, 'jendela 1 selesai');
// Simulasi pemulihan ekor: channel yang jendela selamatnya
// mulai di since 25 — probe 16 gagal, 32 lolos, sempit ke
// 24 (gagal), 28 (lolos), 26 (lolos), 25 (lolos) -> berhenti.
{
  let gagal = 16; let lolos = 32; const selamat = (s) => s >= 25;
  let langkah = 0;
  while (!hubProbeSempitSelesai(gagal, lolos) && langkah < 10) {
    const tengah = hubSinceSempit(gagal, lolos);
    if (selamat(tengah)) lolos = tengah; else gagal = tengah;
    langkah++;
  }
  assert.strictEqual(lolos, 25, 'penyempitan berhenti tepat di since terkecil yang selamat');
  assert.ok(langkah <= 4, 'penyempitan berhenti dalam beberapa langkah');
}
// Kewajiban sumber mesin muat riwayat.
assert.ok(appJs.includes('async function hubMuatRiwayatAwal('), 'hubMuatRiwayatAwal harus ada');
{
  const awal = appJs.indexOf('async function hubSinkronGrup(');
  const akhir = appJs.indexOf('async function hubPollTick(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes('const awal = await hubMuatRiwayatAwal(g);'), 'sinkron awal (lastId 0 + feed kosong) harus lewat hubMuatRiwayatAwal');
  assert.ok(badan.includes('if (awal.terpotong) feed.riwayatTerpotong = true;'), 'hasil terpotong ditandai di feed');
  assert.ok(badan.includes('hubGabungPesan(feed.messages, masuk)'), 'halaman-halaman digabung dengan penggabung yang sama (dedup + urut + lastId)');
}
{
  const awal = appJs.indexOf('async function hubMuatRiwayatAwal(');
  const akhir = appJs.indexOf('async function hubSinkronGrup(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes('await hubAmbilSejak(slug, 0)'), 'ambil penuh since=0 dicoba lebih dulu (jalur 1.0.25)');
  assert.ok(badan.includes('terpotong: pesan.length >= 200'), 'jendela server jenuh (200) ditandai terpotong dengan jujur');
  assert.ok(badan.includes('hubSinceProbeBerikut(since)'), 'fallback memakai jadwal probe since naik');
  assert.ok(badan.includes('hubSinceSempit(gagal, lolos)'), 'fallback mempersempit biner untuk ekor maksimal');
  assert.ok(badan.includes('if (lolos < 0) throw e;'), 'semua probe gagal -> galat asli yang dilaporkan, bukan ditelan');
  assert.ok(badan.includes('return { pesan: pesanLolos, terpotong: true };'), 'fallback berhasil -> hasil ditandai terpotong');
}
{
  const awal = appJs.indexOf('function renderHubFeed(');
  const akhir = appJs.indexOf('function renderHubToggle(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes('if (feed.riwayatTerpotong)'), 'feed harus menampilkan catatan bila riwayat terpotong');
  assert.ok(badan.includes('pesan terakhir. Riwayat yang lebih lama dari itu belum bisa dimuat dari hub.'), 'catatan feed harus jujur: yang tampil pesan terakhir, riwayat lama belum bisa dimuat');
}

/* ---------- 7. Konfirmasi kosong (1.0.27, anti-loop) ---------- */
// Positif: isinya HANYA konfirmasi pendek (+ mention/emoji/
// tanda baca) -> true, tidak boleh membel/membangunkan.
assert.strictEqual(hubKonfirmasiKosong('Siap @luna', MEMBERS), true, '"Siap @luna" = konfirmasi kosong');
assert.strictEqual(hubKonfirmasiKosong('Siap @ariel 😄', MEMBERS), true, '"Siap @ariel 😄" = konfirmasi kosong (emoji dibuang)');
assert.strictEqual(hubKonfirmasiKosong('Hadir Beb.', MEMBERS), true, '"Hadir Beb." = konfirmasi kosong');
assert.strictEqual(hubKonfirmasiKosong('Siap, Beb @pian. Tes diterima.', MEMBERS), true, '"Siap, Beb @pian. Tes diterima." = konfirmasi kosong');
assert.strictEqual(hubKonfirmasiKosong('Siap @Luna Maya', MEMBERS), true, 'mention nama tampil lengkap ikut dibuang');
assert.strictEqual(hubKonfirmasiKosong('oke siap aman', MEMBERS), true, 'tiga kata konfirmasi tanpa mention = kosong');
assert.strictEqual(hubKonfirmasiKosong('Siap @all', MEMBERS), true, '"Siap @all" tetap konfirmasi kosong — @all tidak menyelamatkannya');
// Negatif: ada materi (pertanyaan/tugas/angka/kalimat) -> false.
assert.strictEqual(hubKonfirmasiKosong('Siap, angka singkong dari BPS ya @mika', MEMBERS), false, 'ada materi (angka singkong dari BPS) -> bukan kosong');
assert.strictEqual(hubKonfirmasiKosong('Siap — @luna sumbernya dari mana?', MEMBERS), false, 'ada pertanyaan -> bukan kosong');
assert.strictEqual(hubKonfirmasiKosong('@luna tolong cek angka singkong 214% ya', MEMBERS), false, 'pesan tugas biasa -> bukan kosong');
assert.strictEqual(hubKonfirmasiKosong('Siap, naik 214 persen', MEMBERS), false, 'angka di sisa teks = ada materi -> bukan kosong');
assert.strictEqual(hubKonfirmasiKosong('Siap siap siap siap siap', MEMBERS), false, 'lebih dari 4 kata -> bukan konfirmasi kosong');
assert.strictEqual(hubKonfirmasiKosong('@luna', MEMBERS), false, 'mention polos tanpa kata apa pun bukan konfirmasi (tetap membel)');
assert.strictEqual(hubKonfirmasiKosong('', MEMBERS), false, 'pesan kosong bukan konfirmasi kosong');
assert.strictEqual(hubKonfirmasiKosong(null, MEMBERS), false, 'null aman');
// Integrasi deteksi bel: pesan konfirmasi dari anggota TIDAK
// membel siapa pun, walau ber-mention; pesan berisi tetap.
assert.deepStrictEqual(
  namaSasaran({ id: 50, sender: 'ariel', body: 'Siap @luna.' }),
  [], 'konfirmasi "Siap @luna" dari anggota tidak membel (obat loop)');
assert.deepStrictEqual(
  namaSasaran({ id: 51, sender: 'luna', body: 'Siap @ariel 😄' }),
  [], 'konfirmasi balik juga tidak membel — rantai putus');
assert.deepStrictEqual(
  namaSasaran({ id: 52, sender: 'ariel', body: 'Siap @luna, ini angka singkong dari BPS' }),
  ['Luna Maya'], 'pesan berisi yang diawali "Siap" tetap membel normal');
// Kewajiban sumber: antar-bangun Pian juga melewati detektor.
{
  const awalB = appJs.indexOf('function hubBangunkan(');
  const akhirB = appJs.indexOf('async function hubBelPompa(', awalB);
  assert.ok(appJs.slice(awalB, akhirB).includes('hubKonfirmasiKosong(isiPesanTerkirim, anggotaGrup)'), 'hubBangunkan harus menyaring konfirmasi kosong pemilik');
  const awalD = appJs.indexOf('function hubDeteksiBel(');
  const akhirD = appJs.indexOf('function hubSasaranBangun(', awalD);
  assert.ok(appJs.slice(awalD, akhirD).includes('hubKonfirmasiKosong(msg.body, members)'), 'hubDeteksiBel harus menyaring konfirmasi kosong anggota');
}

/* ---------- 8. @all antar-anggota (1.0.27) ---------- */
assert.strictEqual(hubAdaMentionAll('@all rapat'), true, '@all terdeteksi');
assert.strictEqual(hubAdaMentionAll('halo @SEMUA'), true, '@SEMUA kapital terdeteksi');
assert.strictEqual(hubAdaMentionAll('@semua'), true, '@semua terdeteksi');
assert.strictEqual(hubAdaMentionAll('@allow sebentar'), false, '"@allow" BUKAN @all');
assert.strictEqual(hubAdaMentionAll('@semuaa'), false, '"@semuaa" BUKAN @semua');
assert.strictEqual(hubAdaMentionAll('@luna @mika'), false, 'mention biasa bukan @all');
assert.strictEqual(hubAdaMentionAll('tidak ada mention'), false, 'tanpa mention bukan @all');
// Anggota -> semua anggota lain (pengirim + manohara tetap
// tidak dibel, persis aturan sasaran bel yang sudah ada).
assert.deepStrictEqual(
  namaSasaran({ id: 60, sender: 'luna', body: '@all ada info baru nih' }),
  ['Ariel Tatum', 'Dian Sastro', 'Mika Tambayong'], '@all dari anggota membel semua anggota lain (bukan diri sendiri, bukan manohara)');
assert.deepStrictEqual(
  namaSasaran({ id: 61, sender: 'manohara', body: '@semua tantangan baru: cek angka ini' }),
  ['Luna Maya', 'Ariel Tatum', 'Dian Sastro', 'Mika Tambayong'], '@semua dari manohara membel keempat anggota');
assert.deepStrictEqual(
  namaSasaran({ id: 62, sender: 'luna', body: '@allow bukan buat semua' }),
  [], '"@allow" dari anggota tidak membel siapa-siapa');
// Composer: entri "all — semua anggota" di daftar saran.
{
  const awal = appJs.indexOf('function updateMentionPopup(');
  const akhir = appJs.indexOf('function pilihMention(', awal);
  const badan = appJs.slice(awal, akhir);
  assert.ok(badan.includes("role: 'semua anggota'"), 'popup mention harus memuat entri @all berlabel "semua anggota"');
  assert.ok(badan.includes("name: 'all'"), 'entri @all menyisipkan token "@all"');
}

/* ---------- 9. Klem panel rentang baru (1.0.27) ---------- */
// panelLebarMaks + panelKlemLebar diekstrak dari badan
// app.js (di antara tetapan panel dan ikatPembatasPanel)
// dan dievaluasi headless dengan lebar jendela eksplisit.
{
  const awal = appJs.indexOf('const PANEL_LEBAR_MIN = 260;');
  const akhir = appJs.indexOf('function ikatPembatasPanel(', awal);
  assert.ok(awal >= 0 && akhir > awal, 'blok logika panel harus ada di app.js');
  const ctxP = {};
  vm.createContext(ctxP);
  vm.runInContext(
    appJs.slice(awal, akhir) +
    '\n;globalThis.__panel = { panelLebarMaks, panelKlemLebar, PANEL_LEBAR_MIN, PANEL_LEBAR_MAKS, PANEL_LEBAR_BAWAAN };',
    ctxP
  );
  const { panelLebarMaks, panelKlemLebar, PANEL_LEBAR_MIN, PANEL_LEBAR_MAKS, PANEL_LEBAR_BAWAAN } = ctxP.__panel;
  assert.strictEqual(PANEL_LEBAR_MIN, 260, 'minimum panel tetap 260px');
  assert.strictEqual(PANEL_LEBAR_MAKS, 1100, 'langit-langit keras panel = 1100px');
  assert.strictEqual(PANEL_LEBAR_BAWAAN, 330, 'bawaan panel tetap 330px');
  // Batas atas hidup = min(1100, 55% lebar jendela).
  assert.strictEqual(panelLebarMaks(2000), 1100, 'jendela 2000 -> maks 1100 (langit-langit)');
  assert.strictEqual(panelLebarMaks(1000), 550, 'jendela 1000 -> maks 550 (55%)');
  assert.strictEqual(panelLebarMaks(800), 440, 'jendela 800 -> maks 440 (55%)');
  assert.strictEqual(panelLebarMaks(400), 260, 'jendela sempit -> maks tidak di bawah minimum 260');
  // Klem: nilai lama dihormati di rentang baru, tepi diklem.
  assert.strictEqual(panelKlemLebar(680, 2000), 680, 'nilai tersimpan lama 680 tetap dihormati');
  assert.strictEqual(panelKlemLebar(900, 2000), 900, '900 kini boleh (dulu terklem 680)');
  assert.strictEqual(panelKlemLebar(2000, 2000), 1100, 'di atas langit-langit -> 1100');
  assert.strictEqual(panelKlemLebar(500, 800), 440, 'jendela 800 -> 500 terklem ke 440');
  assert.strictEqual(panelKlemLebar(100, 2000), 260, 'di bawah minimum -> 260');
  assert.strictEqual(panelKlemLebar(NaN, 2000), 330, 'bukan angka -> bawaan 330');
  assert.strictEqual(panelKlemLebar(undefined), 330, 'kosong -> bawaan 330');
  // Kewajiban sumber: seretan + pembaca tersimpan memakai klem.
  const awalI = appJs.indexOf('function ikatPembatasPanel(');
  const akhirI = appJs.indexOf('/* ================= Ikat tombol', awalI);
  assert.ok(appJs.slice(awalI, akhirI).includes('panelKlemLebar('), 'seretan pembatas harus memakai panelKlemLebar');
  assert.ok(appJs.includes('return panelKlemLebar(state && state.settings ? state.settings.panelWidth : NaN);'), 'panelLebarTersimpan harus lewat panelKlemLebar');
}

console.log('SEMUA TES BEL LOLOS: deteksi mention anggota (satu/banyak/dobel-satu/slug lengkap/asing diabaikan); idempoten per id persisten; pesan pian bukan bel; tanpa mention tidak membel; @pian/@manohara/diri-sendiri tidak dibel; pengirim manohara membel anggota lain; formatter bel persis pola (label nama tampil pengirim) + regresi antar-bangun 1.0.25 utuh; mesin (tersambung ke sinkron dengan syarat lastIdSebelum > 0, muat awal hanya menandai, antrean pompa + jeda 1,5 dtk global/4 dtk per akun, tahan saat relayBusy, hubAntarBangun tanpa waitReply, nol tulis ke hub, anggota belum terkalibrasi/belum terkunci dilewati, berkas terlindung bersih); scroll feed hub (keputusan murni: dekat dasar/paksa/render pertama -> bawah, di atas + pesan baru -> tahan + pil, di atas tanpa pesan baru -> tetap; renderHubFeed mengukur sebelum render + pil terpasang/terikat + kiriman sendiri paksaBawah + jalur relay menyembunyikan pil); aturan @ antar-bangun (ber-mention -> hanya sasaran yang disebut, tanpa mention -> semua anggota, @manohara diabaikan sebagai sasaran tanpa menjatuhkan ke siaran); paging riwayat hub (jadwal probe since eksponensial + penyempitan biner teruji simulasi, muat awal ambil-penuh-dulu + fallback ekor + tanda terpotong + kartu jujur di feed). konfirmasi kosong 1.0.27 (detektor murni: positif ’Siap @luna’/’Siap @ariel 😄’/’Hadir Beb.’/’Siap, Beb @pian. Tes diterima.’, negatif berisi pertanyaan/tugas/angka/kalimat materi; terpasang di hubDeteksiBel + hubBangunkan; pesan berisi tetap membel); @all 1.0.27 (token persis all/semua, ’@allow’ tidak kena; anggota -> semua anggota lain kecuali pengirim + manohara, Pian -> semua anggota grup menimpa mention biasa, entri ’all — semua anggota’ di saran composer); panel lebih lebar 1.0.27 (panelLebarMaks = min(1100, 55% lebar jendela), min tetap 260, panelKlemLebar menghormati nilai lama + dipakai seretan dan panelLebarTersimpan).');
