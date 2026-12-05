'use strict';
/*
 * Uji SLOT AKUN 6–10 (1.0.31) — headless.
 *
 * Fitur ini ADITIF di atas basis 1.0.30 (perintah pemilik:
 * yang sudah bisa jangan diobrak-abrik): lima akun lama
 * tidak berubah; yang baru = lima slot tambahan yang diikat
 * ke anggota hub lewat POST /members (pola Android 1.3.0).
 * Uji ini membuktikan:
 * 1. Helper murni slot (diekstrak dari blok berpenanda di
 *    app.js, dijalankan di vm): validasi nama 1–40 + peran
 *    opsional maks 60 persis kontrak server; penomoran slot
 *    (terkecil kosong 6–10; penuh = total 10 ATAU slot
 *    terikat semua); payload POST; pembacaan respons
 *    (slug/token wajib, cacat -> null); ikatan (hubSlug
 *    persis + slug nama untuk lima lama); daftar anggota
 *    hub tanpa jendela (pian dilewati); bentuk member lokal.
 * 2. Cabang hubSlug di helper hub lama: hubCariAnggota +
 *    hubSlugAnggota mengenali ikatan eksplisit, dan perilaku
 *    nama untuk anggota tanpa hubSlug TIDAK berubah.
 * 3. Kewajiban sumber alur tambah: cek slot SEBELUM
 *    POST /members; POST lewat hubMinta (token Pian dari
 *    settings); galat server diteruskan apa adanya; token
 *    sekali-tampil TIDAK menyentuh state/save/log; batas 10
 *    di HTML + render; berkas terlindung (relay.js/main.js/
 *    preload.js/store.js) bebas logika slot; nol token
 *    tertanam; versi 1.0.34.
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

function ekstrakBlok(penandaMulai, penandaAkhir) {
  const start = appJs.indexOf(penandaMulai);
  const end = appJs.indexOf(penandaAkhir);
  assert.ok(start >= 0 && end > start, 'blok ' + penandaMulai + ' harus ada di app.js');
  return appJs.slice(start, end);
}

/* ---------- 1. Helper murni slot ---------- */
const ctx = {};
vm.createContext(ctx);
vm.runInContext(
  ekstrakBlok('/*mp-slot-helpers-start*/', '/*mp-slot-helpers-end*/') +
  '\n;globalThis.__slot = { SLOT_TOTAL_MAKS, SLOT_NOMOR, slotValidasiNama, slotValidasiPeran, slotNomorTerpakai, slotKosongBerikutnya, slotPenuh, slotPayloadAnggota, slotHasilBuat, slotSudahTerikat, slotAnggotaTanpaJendela, slotBentukMemberLokal };',
  ctx
);
const S = ctx.__slot;

assert.strictEqual(S.SLOT_TOTAL_MAKS, 10, 'total akun maksimal = 10');
assert.deepStrictEqual([...S.SLOT_NOMOR], [6, 7, 8, 9, 10], 'nomor slot = 6..10');

// Validasi nama: kontrak server 1–40 sesudah trim.
assert.strictEqual(S.slotValidasiNama('  Sinta Dewi  ').nama, 'Sinta Dewi', 'nama di-trim');
assert.ok(S.slotValidasiNama('A').ok, '1 karakter boleh');
assert.ok(S.slotValidasiNama('x'.repeat(40)).ok, '40 karakter boleh');
assert.ok(!S.slotValidasiNama('x'.repeat(41)).ok, '41 karakter ditolak');
assert.ok(!S.slotValidasiNama('').ok, 'kosong ditolak');
assert.ok(!S.slotValidasiNama('   ').ok, 'spasi saja ditolak');
assert.ok(!S.slotValidasiNama(null).ok, 'null ditolak');

// Validasi peran: opsional, maks 60.
assert.deepStrictEqual({ ...S.slotValidasiPeran('') }, { ok: true, peran: '', galat: '' }, 'peran kosong sah (bawaan server)');
assert.strictEqual(S.slotValidasiPeran(' Riset ').peran, 'Riset', 'peran di-trim');
assert.ok(S.slotValidasiPeran('x'.repeat(60)).ok, '60 karakter boleh');
assert.ok(!S.slotValidasiPeran('x'.repeat(61)).ok, '61 karakter ditolak');

// Penomoran slot.
const limaLama = [1, 2, 3, 4, 5].map((id) => ({ id, name: 'Lama ' + id }));
assert.deepStrictEqual([...S.slotNomorTerpakai(limaLama)], [], 'lima lama tidak memakai nomor slot');
assert.strictEqual(S.slotKosongBerikutnya(limaLama), 6, 'slot pertama yang kosong = 6');
const sebagian = limaLama.concat([{ id: 6, slot: 6 }, { id: 8, slot: 8 }, { id: 7, slot: 7 }]);
assert.deepStrictEqual([...S.slotNomorTerpakai(sebagian)], [6, 7, 8], 'nomor terpakai terurut');
assert.strictEqual(S.slotKosongBerikutnya(sebagian), 9, 'terkecil kosong berikutnya = 9');
const penuhSlot = limaLama.concat([6, 7, 8, 9, 10].map((n) => ({ id: n, slot: n })));
assert.strictEqual(penuhSlot.length, 10, 'susunan penuh = 10 akun');
assert.strictEqual(S.slotKosongBerikutnya(penuhSlot), null, '10 akun = tidak ada slot');
assert.ok(S.slotPenuh(penuhSlot), 'slotPenuh true pada 10 akun');
const sepuluhTanpaSlot = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }));
assert.strictEqual(S.slotKosongBerikutnya(sepuluhTanpaSlot), null, 'total 10 walau tanpa nomor slot = penuh');
assert.ok(!S.slotPenuh(limaLama), 'lima lama belum penuh');

// Payload POST /members.
assert.deepStrictEqual({ ...S.slotPayloadAnggota('Sinta', '') }, { name: 'Sinta' }, 'peran kosong tidak dikirim (bawaan server)');
assert.deepStrictEqual({ ...S.slotPayloadAnggota(' Sinta ', 'Riset') }, { name: 'Sinta', role: 'Riset' }, 'peran terisi ikut terkirim');

// Pembacaan respons: slug + token wajib.
const hasilOk = S.slotHasilBuat({ member: { slug: 'sinta-dewi', name: 'Sinta Dewi', role: 'Riset' }, token: 'mph_contoh' });
assert.strictEqual(hasilOk.slug, 'sinta-dewi', 'slug dari server');
assert.strictEqual(hasilOk.name, 'Sinta Dewi', 'nama dari server');
assert.strictEqual(hasilOk.token, 'mph_contoh', 'token terekstrak untuk sekali tampil');
assert.strictEqual(S.slotHasilBuat({ member: { slug: 'x' } }), null, 'tanpa token -> null');
assert.strictEqual(S.slotHasilBuat({ token: 'mph_x' }), null, 'tanpa member -> null');
assert.strictEqual(S.slotHasilBuat(null), null, 'respons null -> null');
assert.strictEqual(S.slotHasilBuat({ member: { slug: 'sinta-2', name: 'Sinta 2' }, token: 't' }).role, 'Anggota', 'role hilang -> bawaan Anggota');

// Ikatan + tanpa jendela.
const lokal = [
  { id: 1, name: 'Luna Maya' },
  { id: 2, name: 'Ariel Tatum' },
  { id: 5, name: 'Manohara' },
  { id: 6, name: 'Sinta Dewi', hubSlug: 'sinta-dewi-2', slot: 6 }
];
assert.ok(S.slotSudahTerikat({ slug: 'luna' }, lokal), 'lima lama terikat lewat nama depan');
assert.ok(S.slotSudahTerikat({ slug: 'ariel-tatum' }, lokal), 'lima lama terikat lewat nama lengkap terslug');
assert.ok(S.slotSudahTerikat({ slug: 'sinta-dewi-2' }, lokal), 'akun slot terikat lewat hubSlug persis');
assert.ok(!S.slotSudahTerikat({ slug: 'sinta-dewi' }, lokal), 'slug mirip tapi beda sufiks TIDAK terikat');
assert.ok(!S.slotSudahTerikat({ slug: 'bima' }, lokal), 'anggota asing tidak terikat');
const yatim = S.slotAnggotaTanpaJendela([
  { slug: 'pian', name: 'Pian', role: 'Bos' },
  { slug: 'luna', name: 'Luna Maya', role: 'Riset & angka' },
  { slug: 'sinta-dewi-2', name: 'Sinta Dewi', role: 'Riset' },
  { slug: 'bima', name: 'Bima', role: 'Anggota' }
], lokal);
assert.strictEqual(yatim.length, 1, 'hanya anggota asing yang tanpa jendela (pian dilewati, terikat dilewati)');
assert.strictEqual(yatim[0].slug, 'bima', 'yang tanpa jendela = bima');

// Bentuk member lokal.
const bentuk = S.slotBentukMemberLokal(9, 7, { slug: 'bima', name: 'Bima', role: 'Anggota' }, '#123456');
assert.strictEqual(bentuk.id, 9, 'id lokal baru');
assert.strictEqual(bentuk.slot, 7, 'nomor slot terpasang');
assert.strictEqual(bentuk.hubSlug, 'bima', 'hubSlug terpasang');
assert.strictEqual(bentuk.personaSent, false, 'persona belum terkirim');

/* ---------- 2. Cabang hubSlug di helper hub lama ---------- */
const ctx2 = {};
vm.createContext(ctx2);
vm.runInContext(
  ekstrakBlok('/*mp-hub-helpers-start*/', '/*mp-hub-helpers-end*/') +
  '\n;globalThis.__hub2 = { hubCariAnggota, hubSlugAnggota };',
  ctx2
);
const H = ctx2.__hub2;
const anggotaSlot = { name: 'Sinta Dewi', hubSlug: 'sinta-dewi-2' };
assert.strictEqual(H.hubCariAnggota('sinta-dewi-2', [anggotaSlot]), anggotaSlot, 'hubCariAnggota menemukan akun slot lewat hubSlug persis');
assert.strictEqual(H.hubSlugAnggota(anggotaSlot), 'sinta-dewi-2', 'hubSlugAnggota memprioritaskan hubSlug');
assert.strictEqual(H.hubSlugAnggota({ name: 'Luna Maya' }), 'luna', 'tanpa hubSlug: slug nama depan seperti lama');
assert.strictEqual(H.hubCariAnggota('luna', [{ name: 'Luna Maya' }]).name, 'Luna Maya', 'pencocokan nama lama tidak berubah');
assert.strictEqual(H.hubCariAnggota('sinta-dewi', [anggotaSlot]), null, 'slug tanpa sufiks tidak nyangkut ke akun slot bersufiks');

/* ---------- 3. Kewajiban sumber ---------- */
// Alur tambah: cek slot SEBELUM POST /members.
{
  const awal = appJs.indexOf('function bukaModalTambahAkun(');
  assert.ok(awal >= 0, 'bukaModalTambahAkun harus ada');
  const badan = appJs.slice(awal, appJs.indexOf('function buatPersona(', awal));
  const idxCek = badan.indexOf('slotKosongBerikutnya(state.members) === null');
  const idxPost = badan.indexOf("hubMinta('/members'");
  assert.ok(idxCek >= 0, 'alur tambah harus mengecek slot kosong');
  assert.ok(idxPost > idxCek, 'cek slot harus SEBELUM POST /members (penuh = hub tidak dipanggil)');
  assert.ok(badan.includes("method: 'POST'"), 'pembuatan akun memakai POST');
  assert.ok(badan.includes('slotPayloadAnggota('), 'payload dibangun helper murni');
  assert.ok(badan.includes('slotHasilBuat('), 'respons dibaca helper murni');
  assert.ok(badan.includes('e.message'), 'galat server diteruskan apa adanya ke modal galat');
  assert.ok(badan.includes('slotBentukMemberLokal('), 'member lokal dibentuk helper ikatan');
  assert.ok(badan.includes('g.memberIds.includes(m.id)'), 'akun slot masuk semua grup seperti akun lama');
}
// Token sekali-tampil: tidak menyentuh state/save/log sama sekali.
{
  const awal = appJs.indexOf('function tampilkanTokenAkunSekali(');
  assert.ok(awal >= 0, 'tampilkanTokenAkunSekali harus ada');
  const badan = appJs.slice(awal, appJs.indexOf('function bukaModalGalatTambah(', awal));
  assert.ok(!badan.includes('save('), 'layar token TIDAK boleh menyimpan apa pun');
  assert.ok(!badan.includes('state.'), 'layar token TIDAK boleh menyentuh state');
  assert.ok(!badan.includes('localStorage'), 'layar token TIDAK boleh memakai localStorage');
  assert.ok(!badan.includes('console.'), 'layar token TIDAK boleh menulis log');
  assert.ok(badan.includes('readonly'), 'token tampil di kolom readonly untuk disalin');
  assert.ok(badan.includes('salinKeClipboard(token)'), 'tombol salin memakai pipa clipboard yang ada');
}
// Roster dinamis: GET /members lewat hubMinta + daftar tanpa jendela di modal.
assert.ok(appJs.includes("hubMinta('/members')"), 'roster dibaca lewat GET /members');
assert.ok(appJs.includes('slotAnggotaTanpaJendela(daftar, state.members)'), 'modal tambah memuat daftar anggota hub tanpa jendela');
assert.ok(appJs.includes('belum ada jendelanya di Mac ini'), 'teks jujur tanpa-jendela tampil di UI');
// Batas 10 di UI.
assert.ok(html.includes('id="slot-note"'), 'catatan maksimal 10 ada di sidebar');
assert.ok(html.includes('Maksimal 10 akun'), 'teks maksimal 10 tampil');
assert.ok(appJs.includes('renderSlotKetersediaan'), 'render ketersediaan slot terpasang');
assert.ok(appJs.includes("'btn-add-member', 'btn-home-add-member'"), 'kedua tombol tambah diatur dari satu tempat');
// Berkas terlindung bebas logika slot.
for (const [nama, isi] of [['relay.js', relayJs], ['main.js', mainJs], ['preload.js', preloadJs], ['store.js', storeJs]]) {
  assert.ok(!isi.includes('slotKosongBerikutnya') && !isi.includes("'/members'"), nama + ' tidak boleh memuat logika slot/hub-members');
}
// Nol token tertanam + versi konsisten 1.0.34.
assert.ok(!/mph_[A-Za-z0-9]{16,}/.test(appJs), 'app.js TIDAK BOLEH memuat token hub tertanam');
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version, '1.0.34', 'package.json harus versi 1.0.34');
assert.ok(html.includes('v1.0.34'), 'footer sidebar harus v1.0.34');

console.log('SEMUA TES SLOT LOLOS: validasi nama 1–40 + peran maks 60 persis kontrak server; penomoran slot (terkecil kosong 6–10, penuh = total 10 / slot terikat semua); payload POST /members (role kosong tidak dikirim); respons (slug+token wajib, cacat null, role bawaan); ikatan hubSlug persis + nama untuk lima lama; tanpa-jendela (pian dilewati); cabang hubSlug di hubCariAnggota/hubSlugAnggota tanpa mengubah perilaku nama; alur tambah (cek slot SEBELUM POST, galat server apa adanya, akun masuk semua grup); token sekali-tampil tanpa state/save/log; batas 10 di UI; berkas terlindung bersih; versi 1.0.34.');
