'use strict';
/*
 * Uji REAKSI + BALAS-KUTIP (1.0.30) — headless.
 *
 * Perintah pemilik (2026-12-04 21:54): menu pesan ala
 * WhatsApp (reaksi emoji 👍 ❤️ 😂 😮 😢 🙏 + tambah, Balas /
 * Salin / Bagikan) + "jadi enak bales nya gak perlu pake @
 * dan agent tau" — balasan ke pesan anggota X mengebel X
 * tanpa mention. Versi ini ADITIF di atas 1.0.29: helper
 * murni baru hidup di blok helper hub yang sama; semantik
 * bel diperluas lewat parameter opsional (panggilan lama
 * 3-arg hubDeteksiBel / 2-arg hubSasaranBangun tidak
 * berubah perilakunya). Uji ini membuktikan:
 * 1. Helper murni: deretan emoji; potong teks; cari pesan;
 *    strip kutipan (asal ada / asal lampiran / asal hilang /
 *    bukan balasan); chip reaksi (jumlah, class 'saya',
 *    judul nama pemberi, escape); toggle reaksi lokal
 *    (tambah/lepas/entri kosong hilang/daftar baru);
 *    gabung reaksi server -> peta feed.
 * 2. Pemetaan balas -> target bel: hubTargetBelBalasan
 *    (penulis anggota -> [anggota]; asal pian/manohara/
 *    diri sendiri/tak dikenal/id tak cocok -> []), union
 *    di hubDeteksiBel (balasan tanpa mention tetap membel
 *    penulis asal; balasan + mention = gabungan tanpa
 *    dobel; konfirmasi kosong tetap senyap; regresi
 *    3-arg utuh), union di hubSasaranBangun (penulis asal
 *    ikut dibangunkan walau pesan hanya menyebut orang
 *    lain; manohara tidak; di luar grup tidak).
 * 3. Kewajiban sumber: sinkron mengambil GET /reactions
 *    gabungan; kirim hub membawa reply_to + potret _asal +
 *    antar-bangun ber-penulis-asal; proses bel mencari
 *    pesan asal; feed memasang strip + chip + data-msgid +
 *    menu; HTML/CSS menu + bar kutipan ada; kejujuran
 *    relay (catatan menu + Bagikan = salin); berkas
 *    terlindung bebas logika baru; versi 1.0.30.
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
// hubSasaranBangun memakai routerScanMentions dari blok router.
const rStart = appJs.indexOf('/*mp-router-helpers-start*/');
const rEnd = appJs.indexOf('/*mp-router-helpers-end*/');
assert.ok(rStart >= 0 && rEnd > rStart, 'blok helper router berpenanda harus ada di app.js');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(
  appJs.slice(rStart, rEnd) + '\n' + appJs.slice(start, end) +
  '\n;globalThis.__r = { HUB_EMOJI_REAKSI, hubPotongTeks, hubCariPesan, hubStripKutipanHtml, hubReaksiHtml, hubToggleReaksiLokal, hubGabungReaksi, hubTargetBelBalasan, hubDeteksiBel, hubSasaranBangun };',
  ctx
);
const {
  HUB_EMOJI_REAKSI, hubPotongTeks, hubCariPesan, hubStripKutipanHtml, hubReaksiHtml,
  hubToggleReaksiLokal, hubGabungReaksi, hubTargetBelBalasan, hubDeteksiBel, hubSasaranBangun
} = ctx.__r;

const MEMBERS = [
  { id: 1, name: 'Luna Maya' }, { id: 2, name: 'Ariel Tatum' }, { id: 3, name: 'Dian Sastro' },
  { id: 4, name: 'Mika Tambayong' }, { id: 5, name: 'Manohara' }
];
const namaSasaran = (list) => Array.from(list, (m) => m.name);
// Array hasil fungsi vm dibawa ke realm host dulu (JSON)
// supaya deepStrictEqual tidak tersandung prototipe realm.
const polos = (x) => JSON.parse(JSON.stringify(x));

// Deretan emoji cepat persis perintah pemilik.
assert.deepStrictEqual(Array.from(HUB_EMOJI_REAKSI), ['👍', '❤️', '😂', '😮', '😢', '🙏']);

// Potong teks: spasi dirapikan + elipsis.
assert.strictEqual(hubPotongTeks('  halo\n  dunia  ', 90), 'halo dunia');
assert.strictEqual(hubPotongTeks('1234567890', 5), '1234…');
assert.strictEqual(hubPotongTeks('', 90), '');
assert.strictEqual(hubPotongTeks(null, 90), '');

// Cari pesan per id.
const DAFTAR = [{ id: 10, sender: 'luna', body: 'A' }, { id: 11, sender: 'mika', body: 'B' }];
assert.strictEqual(hubCariPesan(DAFTAR, 11).body, 'B');
assert.strictEqual(hubCariPesan(DAFTAR, '10').body, 'A', 'id string numerik tetap cocok');
assert.strictEqual(hubCariPesan(DAFTAR, 99), null);
assert.strictEqual(hubCariPesan(null, 10), null);

// Strip kutipan.
{
  const strip = hubStripKutipanHtml({ id: 12, sender: 'mika', body: 'x', replyTo: 10 }, DAFTAR[0], MEMBERS, 'Pian');
  assert.ok(strip.includes('data-lompat="10"'), 'strip membawa target lompatan');
  assert.ok(strip.includes('Luna Maya') && strip.includes('>A<') || strip.includes(' A<'), 'strip memuat nama + potongan asal');
  const stripLampiran = hubStripKutipanHtml(
    { id: 13, replyTo: 20 },
    { id: 20, sender: 'pian', body: '', attachment: { name: 'still.png' } },
    MEMBERS, 'Pian'
  );
  assert.ok(stripLampiran.includes('Pian') && stripLampiran.includes('[Lampiran: still.png]'), 'asal lampiran tampil sebagai keterangan lampiran');
  const stripHilang = hubStripKutipanHtml({ id: 14, replyTo: 77 }, null, MEMBERS, 'Pian');
  assert.ok(stripHilang.includes('tidak tampil di feed ini'), 'asal hilang -> strip jujur');
  assert.strictEqual(hubStripKutipanHtml({ id: 15, body: 'biasa' }, null, MEMBERS, 'Pian'), '', 'bukan balasan -> tanpa strip');
  const stripJahat = hubStripKutipanHtml({ id: 16, replyTo: 10 }, { id: 10, sender: 'luna', body: '<b>tebal</b>' }, MEMBERS, 'Pian');
  assert.ok(!stripJahat.includes('<b>tebal</b>'), 'isi asal ter-escape');
}

// Chip reaksi.
{
  const reaksi = [
    { emoji: '👍', members: ['pian', 'luna'] },
    { emoji: '😂', members: ['mika'] },
    { emoji: '❤️', members: [] }
  ];
  const htmlChip = hubReaksiHtml(reaksi, MEMBERS, 'Pian', 'pian');
  assert.ok(htmlChip.includes('👍 2') && htmlChip.includes('😂 1'), 'chip memuat emoji + jumlah');
  assert.ok(!htmlChip.includes('❤️'), 'entri kosong tidak tampil');
  assert.ok(htmlChip.includes('hub-reaksi-chip saya'), 'reaksi saya berclass saya');
  assert.ok(htmlChip.includes('title="Pian, Luna Maya"'), 'judul chip = nama para pemberi (pian -> nama pemilik)');
  assert.strictEqual(hubReaksiHtml([], MEMBERS, 'Pian', 'pian'), '', 'tanpa reaksi -> kosong');
  assert.strictEqual(hubReaksiHtml(null, MEMBERS, 'Pian', 'pian'), '');
}

// Toggle reaksi lokal (optimistis).
{
  const awal = [{ emoji: '👍', members: ['luna'] }];
  const tambah = hubToggleReaksiLokal(awal, '👍', 'pian');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(tambah)), [{ emoji: '👍', members: ['luna', 'pian'] }], 'belum ada -> ditambah di urutan akhir');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(awal)), [{ emoji: '👍', members: ['luna'] }], 'daftar asal tidak berubah (hasil = daftar baru)');
  const lepas = hubToggleReaksiLokal(tambah, '👍', 'pian');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(lepas)), [{ emoji: '👍', members: ['luna'] }], 'sudah ada -> dilepas');
  const habis = hubToggleReaksiLokal(lepas, '👍', 'luna');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(habis)), [], 'entri yang kosong hilang');
  const emojiBaru = hubToggleReaksiLokal(awal, '🙏', 'pian');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(emojiBaru)),
    [{ emoji: '👍', members: ['luna'] }, { emoji: '🙏', members: ['pian'] }], 'emoji baru ditambah sebagai entri baru');
}

// Gabung reaksi server -> peta feed.
{
  const peta = hubGabungReaksi([
    { messageId: 10, emoji: '👍', members: ['luna'] },
    { messageId: 10, emoji: '😂', members: ['mika', 'pian'] },
    { messageId: 11, emoji: '👍', members: ['dian'] },
    { messageId: 'x', emoji: '👍', members: [] },
    null
  ]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(peta)), {
    10: [{ emoji: '👍', members: ['luna'] }, { emoji: '😂', members: ['mika', 'pian'] }],
    11: [{ emoji: '👍', members: ['dian'] }]
  }, 'peta per id pesan; entri rusak dibuang');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(hubGabungReaksi(null))), {});
}

/* ---------- 2. Pemetaan balas -> target bel ---------- */
const PESAN_MIKA = { id: 50, sender: 'mika', body: 'Still EP13 sudah aku cek.' };
const PESAN_PIAN = { id: 51, sender: 'pian', body: 'Bagus.' };
const PESAN_MANO = { id: 52, sender: 'manohara', body: 'Siap.' };

assert.deepStrictEqual(namaSasaran(hubTargetBelBalasan({ id: 60, sender: 'luna', replyTo: 50 }, PESAN_MIKA, MEMBERS)), ['Mika Tambayong'],
  'balasan ke pesan anggota -> penulis asal dibel');
assert.deepStrictEqual(polos(hubTargetBelBalasan({ id: 61, sender: 'luna', replyTo: 51 }, PESAN_PIAN, MEMBERS)), [],
  'balasan ke pesan Pian -> tidak ada bel (pemilik tidak dibel)');
assert.deepStrictEqual(polos(hubTargetBelBalasan({ id: 62, sender: 'luna', replyTo: 52 }, PESAN_MANO, MEMBERS)), [],
  'balasan ke pesan manohara -> tidak dibel');
assert.deepStrictEqual(polos(hubTargetBelBalasan({ id: 63, sender: 'mika', replyTo: 50 }, PESAN_MIKA, MEMBERS)), [],
  'balasan ke pesan sendiri -> tidak membel diri');
assert.deepStrictEqual(polos(hubTargetBelBalasan({ id: 64, sender: 'luna', replyTo: 99 }, PESAN_MIKA, MEMBERS)), [],
  'id asal tidak cocok -> []');
assert.deepStrictEqual(polos(hubTargetBelBalasan({ id: 65, sender: 'luna' }, PESAN_MIKA, MEMBERS)), [],
  'tanpa replyTo -> []');
assert.deepStrictEqual(polos(hubTargetBelBalasan({ id: 66, sender: 'luna', replyTo: 50 }, null, MEMBERS)), [],
  'asal tidak ditemukan -> []');

// Union di hubDeteksiBel.
assert.deepStrictEqual(
  namaSasaran(hubDeteksiBel({ id: 70, sender: 'luna', body: 'Sumbernya dari BPS ya', replyTo: 50 }, MEMBERS, [], PESAN_MIKA)),
  ['Mika Tambayong'],
  'balasan TANPA mention tetap membel penulis asal — inti fitur ini');
assert.deepStrictEqual(
  namaSasaran(hubDeteksiBel({ id: 71, sender: 'luna', body: '@dian ini buktinya, sumbernya BPS', replyTo: 50 }, MEMBERS, [], PESAN_MIKA)),
  ['Dian Sastro', 'Mika Tambayong'],
  'balasan + mention = gabungan (mention dulu, lalu penulis asal)');
assert.deepStrictEqual(
  namaSasaran(hubDeteksiBel({ id: 72, sender: 'luna', body: '@mika sekalian aku tag juga', replyTo: 50 }, MEMBERS, [], PESAN_MIKA)),
  ['Mika Tambayong'],
  'penulis asal yang juga di-mention tetap satu bel');
assert.deepStrictEqual(
  polos(hubDeteksiBel({ id: 73, sender: 'luna', body: 'Siap', replyTo: 50 }, MEMBERS, [], PESAN_MIKA)),
  [],
  'konfirmasi kosong tetap senyap walau membalas');
assert.deepStrictEqual(
  namaSasaran(hubDeteksiBel({ id: 74, sender: 'luna', body: '@mika tolong cek' }, MEMBERS, [])),
  ['Mika Tambayong'],
  'regresi: panggilan 3-arg (tanpa pesanAsal) persis perilaku lama');
assert.deepStrictEqual(
  polos(hubDeteksiBel({ id: 75, sender: 'luna', body: 'halo semua', replyTo: 51 }, MEMBERS, [], PESAN_PIAN)),
  [],
  'balasan anggota ke pesan Pian tanpa mention -> tidak membel siapa pun');

// Union di hubSasaranBangun (antar-bangun Pian).
{
  const grup = MEMBERS.slice();
  const mika = MEMBERS[3];
  const mano = MEMBERS[4];
  assert.deepStrictEqual(
    namaSasaran(hubSasaranBangun('@luna tolong teruskan', grup, mika)),
    ['Luna Maya', 'Mika Tambayong'],
    'Pian membalas pesan Mika sambil menyebut Luna -> Luna + Mika dibangunkan');
  assert.deepStrictEqual(
    namaSasaran(hubSasaranBangun('@luna tolong teruskan', grup, mano)),
    ['Luna Maya'],
    'penulis asal manohara tidak pernah dibangunkan');
  assert.deepStrictEqual(
    namaSasaran(hubSasaranBangun('@luna tolong teruskan', grup, { id: 99, name: 'Orang Lain' })),
    ['Luna Maya'],
    'penulis asal di luar grup tidak ditambahkan');
  assert.deepStrictEqual(
    namaSasaran(hubSasaranBangun('Selamat pagi semua', grup, mika)),
    namaSasaran(grup),
    'tanpa mention -> semua anggota (perilaku lama utuh, penulis asal sudah termasuk)');
  assert.deepStrictEqual(
    namaSasaran(hubSasaranBangun('@luna tolong teruskan', grup)),
    ['Luna Maya'],
    'regresi: panggilan 2-arg persis perilaku lama');
}

/* ---------- 3. Kewajiban sumber ---------- */
assert.ok(appJs.includes("hubMinta('/reactions?channel='"), 'sinkron hub mengambil GET /reactions gabungan per channel');
assert.ok(appJs.includes("hubMinta('/reactions', {"), 'kirim reaksi lewat POST /reactions');
assert.ok(appJs.includes('kiriman.reply_to = kutipan.id'), 'kirim hub menyertakan reply_to dari kutipan terpasang');
assert.ok(appJs.includes('temp._asal = {'), 'pesan optimistis membawa potret pesan asal untuk strip kutipan');
assert.ok(appJs.includes('hubBangunkan(g, isiBel, penulisAsal)'), 'antar-bangun menerima penulis asal');
assert.ok(appJs.includes('hubDeteksiBel(msg, state.members, g.hubBelIds, asal)'), 'proses bel mencari pesan asal dan menyerahkannya ke deteksi');
assert.ok(appJs.includes('hubStripKutipanHtml(msg, asalPesan, state.members, state.owner.name)'), 'feed hub memasang strip kutipan');
assert.ok(appJs.includes('hubReaksiHtml(feed.reactions[msg.id] || []'), 'feed hub memasang chip reaksi dari peta feed');
assert.ok(appJs.includes('card.dataset.msgid'), 'balon server membawa data-msgid');
assert.ok(appJs.includes('ikatMenuPesanHub(card, g, msg)'), 'balon hub terikat menu pesan');
assert.ok(appJs.includes('ikatMenuPesanRelay(card, msg)'), 'balon relay terikat menu sebatasnya');
assert.ok(appJs.includes('setTimeout(() => { tahanTimer = null; bukaMenuPesanHub(x, y, g, msg); }, 550)'), 'klik-lama (tahan 550ms) membuka menu hub');
assert.ok(appJs.includes("teksBagikanHub(msg)"), 'Bagikan hub = teks + tautan file');
assert.ok(appJs.includes('Reaksi emoji + balas-kutip hanya ada di grup Mode Hub.'), 'menu relay jujur: reaksi + balas-kutip hanya Mode Hub');
assert.ok(html.includes('id="pesan-menu"'), 'HTML punya elemen menu pesan');
assert.ok(html.includes('id="kutipan-bar"'), 'HTML punya bar kutipan di atas composer');
assert.ok(css.includes('.msg-quote') && css.includes('.hub-reaksi-chip') && css.includes('#pesan-menu'), 'CSS memuat gaya kutipan + chip + menu');
[relayJs, mainJs, preloadJs, storeJs].forEach((src, i) => {
  assert.ok(!src.includes('hubKirimReaksi') && !src.includes('hubTargetBelBalasan') && !src.includes('pesan-menu'),
    'berkas terlindung #' + i + ' tidak boleh memuat logika reaksi/menu');
});

// Versi konsisten 1.0.30.
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version, '1.0.30', 'package.json harus versi 1.0.30');
assert.ok(html.includes('v1.0.30'), 'footer sidebar harus v1.0.30');

console.log('SEMUA TES REAKSI LOLOS: helper murni (emoji persis; potong teks; cari pesan; strip kutipan ada/lampiran/hilang/bukan-balasan + escape; chip reaksi jumlah/class-saya/judul-nama; toggle lokal tambah-lepas-hilang + daftar baru; gabung reaksi server -> peta); pemetaan balas->bel (penulis anggota dibel tanpa @; pian/manohara/diri-sendiri/asing/id-tak-cocok tidak; union mention+balasan tanpa dobel; konfirmasi kosong senyap; regresi 3-arg/2-arg utuh; antar-bangun Pian ikut membangunkan penulis asal); kewajiban sumber (GET /reactions gabungan di sinkron, POST /reactions, reply_to + _asal di kirim, proses bel ber-asal, strip+chip+data-msgid+menu di feed, HTML/CSS menu + bar kutipan, kejujuran relay, berkas terlindung bersih, versi 1.0.30).');
