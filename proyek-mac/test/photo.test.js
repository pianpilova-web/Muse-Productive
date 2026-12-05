'use strict';
/*
 * Uji alur foto avatar (perbaikan 1.0.2) — headless, tanpa Electron.
 *
 * Bug 1.0.1: di dialog Atur akun foto terpilih dan pratinjau muncul, klik
 * Simpan menutup dialog normal, tapi avatar tidak pernah berubah. Akarnya
 * di src/renderer/app.js: handler tombol modal-ok memanggil closeModal()
 * SEBELUM handler Simpan; closeModal() mengosongkan stagedPhoto sehingga
 * commit `m.photo = stagedPhoto` tidak pernah terjadi.
 *
 * Uji ini membuktikan:
 * 1. Rantai simpan foto utuh: data URL foto asli (PNG 1600x1600) dipasang
 *    ke anggota -> Store.save -> muat ulang dari disk -> field foto utuh
 *    dan data URL-nya valid (bisa didekode balik jadi gambar PNG asli).
 * 2. Matematika perkecil prosesFoto: sisi terpanjang 1600 -> 256 piksel.
 * 3. Regresi sumber: handler modal-ok menjalankan handler Simpan SEBELUM
 *    closeModal(); main.js bebas penonaktif GPU (GPU aktif); composer grup
 *    punya handler Enter yang menghormati tombol Kirim.
 * 4. Regresi 1.0.3: main.js polos ala 1.0.0 (tanpa show:false /
 *    ready-to-show / timer cadangan / log startup); relay grup punya
 *    parser @mention, status hidup per anggota, catatan menetap
 *    "belum menjawab", dan balasan dipasang segera di dalam loop.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');

/* ---------- 1. Foto asli -> simpan -> muat ulang -> utuh & valid ---------- */
const pngPath = path.join(os.homedir(), 'workspace/your_files/foto-profil-anggota/foto-luna-maya.png');
assert.ok(fs.existsSync(pngPath), 'file foto uji harus ada: ' + pngPath);
const pngBuf = fs.readFileSync(pngPath);
assert.strictEqual(pngBuf.readUInt32BE(16), 1600, 'foto uji harus 1600 piksel lebar (IHDR)');
assert.strictEqual(pngBuf.readUInt32BE(20), 1600, 'foto uji harus 1600 piksel tinggi (IHDR)');
const dataUrl = 'data:image/png;base64,' + pngBuf.toString('base64');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-foto-'));
const store = new Store(dir);
const data = store.load();
data.members[0].photo = dataUrl; // setara commit handler Simpan: m.photo = stagedPhoto
store.save(data);

const ulang = new Store(dir).load();
assert.strictEqual(ulang.members[0].photo, dataUrl, 'field foto harus utuh setelah muat ulang dari disk');
assert.strictEqual(ulang.members[1].photo, null, 'anggota lain tidak ikut berubah');

// Data URL bisa didekode balik menjadi gambar PNG yang sama persis.
const m = /^data:image\/png;base64,(.+)$/.exec(ulang.members[0].photo);
assert.ok(m, 'foto tersimpan harus data URL PNG yang valid');
const decoded = Buffer.from(m[1], 'base64');
assert.ok(decoded.equals(pngBuf), 'hasil dekode data URL harus identik dengan file foto asli');
assert.strictEqual(decoded.toString('ascii', 1, 4), 'PNG', 'tanda tangan PNG harus terbaca');

// Lepas foto juga persisten.
ulang.members[0].photo = null;
new Store(dir).save(ulang);
assert.strictEqual(new Store(dir).load().members[0].photo, null, 'lepas foto harus persisten');
fs.rmSync(dir, { recursive: true, force: true });

/* ---------- 2. Matematika perkecil ala prosesFoto (maks 256) ---------- */
function targetSize(w, h) {
  const max = 256;
  const scale = Math.min(1, max / Math.max(w, h));
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}
assert.deepStrictEqual(targetSize(1600, 1600), [256, 256], 'PNG 1600x1600 harus diperkecil ke 256x256');
assert.deepStrictEqual(targetSize(1600, 900), [256, 144], 'gambar lebar harus proporsional');
assert.deepStrictEqual(targetSize(200, 120), [200, 120], 'gambar kecil tidak diperbesar');

/* ---------- 3. Regresi sumber ---------- */
const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');

// 3a. Handler modal-ok: handler Simpan jalan SEBELUM closeModal().
const handlerStart = appJs.indexOf("$('#modal-ok').addEventListener('click'");
assert.ok(handlerStart >= 0, 'handler modal-ok harus ada');
const handlerBlock = appJs.slice(handlerStart, handlerStart + 700);
const idxSubmit = handlerBlock.indexOf('if (fn) fn();');
const idxClose = handlerBlock.indexOf('closeModal();');
assert.ok(idxSubmit >= 0 && idxClose >= 0, 'handler modal-ok harus memuat pemanggilan handler + closeModal');
assert.ok(idxSubmit < idxClose, 'REGRESI BUG FOTO: handler Simpan harus jalan SEBELUM closeModal()');

// 3b. GPU aktif di 1.0.2: tidak ada penonaktif GPU yang aktif di main.js
// (penyebutan di komentar penjelasan diperbolehkan).
const mainCodeOnly = mainJs.split('\n').filter((l) => !/^\s*(\*|\/\/)/.test(l)).join('\n');
for (const token of ['disableHardwareAcceleration()', "appendSwitch('disable-gpu'", "appendSwitch('use-gl'", "appendSwitch('use-angle'", "'swiftshader'"]) {
  assert.ok(!mainCodeOnly.includes(token), 'main.js tidak boleh menonaktifkan GPU: ' + token);
}

// 3c. Enter = kirim di composer grup, terkunci selama tombol Kirim nonaktif.
assert.ok(appJs.includes("$('#composer-input').addEventListener('keydown'"), 'composer grup harus punya handler keydown');
assert.ok(appJs.includes("if (!$('#btn-kirim').disabled) kirimGrup();"), 'Enter harus menghormati keadaan tombol Kirim');

// 3d. Basis startup 1.0.3 = perilaku 1.0.0 PERSIS: jendela langsung tampil.
// Rantai startup 1.0.1/1.0.2 (show:false + ready-to-show + timer cadangan
// + log startup) terbukti bikin aplikasi tidak pernah tampil di Mac
// pemilik — tidak boleh ada sisa satu pun di KODE main.js (penyebutan di
// komentar penjelasan diperbolehkan, sama seperti uji GPU di 3b).
for (const token of ['show: false', 'show:false', 'ready-to-show', 'muse-productive-startup.log', 'logStartup', 'setTimeout']) {
  assert.ok(!mainCodeOnly.includes(token), 'REGRESI STARTUP 1.0.3: main.js harus polos ala 1.0.0, dilarang ada: ' + token);
}
assert.ok(mainCodeOnly.includes('win.loadFile('), 'main.js 1.0.3 harus memuat renderer langsung seperti 1.0.0');

// 3e. Relay grup 1.0.3 + RONDE PARALEL 1.0.7: @mention menyaring
// sasaran, status hidup per anggota di feed, catatan menetap "belum
// menjawab", balasan dipasang segera per anggota begitu terpanen
// (addMessageToState di dalam fase panen paralel, bukan ditahan
// sampai ronde selesai). Aserti loop sekuensial 1.0.3 diganti
// struktur jalurnya 1.0.7 — semantiknya sama, orkestrasinya paralel.
assert.ok(appJs.includes('function parseMentionTargets('), 'relay harus punya parser @mention');
assert.ok(appJs.includes('return found.length ? found : members;'), 'tanpa mention cocok = broadcast ke semua anggota');
assert.ok(appJs.includes('liveRound'), 'feed grup harus punya status hidup per anggota selama ronde');
assert.ok(appJs.includes('sedang menjawab…'), 'status hidup harus menampilkan tahap menjawab per anggota');
assert.ok(appJs.includes("senderType: 'system'"), 'kegagalan panen harus jadi catatan menetap di feed');
assert.ok(appJs.includes('belum menjawab'), 'catatan feed harus menyebut anggota belum menjawab');
const loopStart = appJs.indexOf('const lanes = await Promise.all(members.map(async (m) => {');
const loopEnd = appJs.indexOf("setRelayStatus('Selesai:", loopStart);
assert.ok(loopStart >= 0 && loopEnd > loopStart, 'jalur relay paralel per anggota harus ada (1.0.7)');
assert.ok(appJs.slice(loopStart, loopEnd).includes('addMessageToState'), 'balasan harus dipasang ke feed di DALAM fase per anggota, bukan ditahan sampai ronde selesai');

// 3f. Lampiran grup 1.0.3: tombol + input file di composer, media tampil
// di feed, keterangan lampiran jujur di teks relay, batas ukuran ada.
const indexHtml = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
assert.ok(indexHtml.includes('id="btn-lampirkan"'), 'composer grup harus punya tombol lampirkan');
assert.ok(indexHtml.includes('id="f-lampiran"'), 'composer grup harus punya input file lampiran');
assert.ok(!indexHtml.includes('accept="image/png'), 'input lampiran menerima video MP4 — sejak 1.0.29 tanpa allowlist accept (semua tipe bisa dipilih; validasi jenis/ukuran di staging: relay foto/video, Mode Hub tipe apa pun maks. 30 MB)');
assert.ok(appJs.includes('function prosesLampiran('), 'app.js harus punya prosesLampiran');
assert.ok(appJs.includes('LAMPIRAN_MAKS'), 'lampiran harus punya batas ukuran');
assert.ok(appJs.includes('msg.attachment'), 'feed harus merender lampiran pesan');
assert.ok(appJs.includes('msg-media'), 'lampiran harus tampil sebagai media di feed');
assert.ok(appJs.includes('kamu hanya menerima keterangan lampirannya, bukan file aslinya'), 'relay wajib jujur: anggota menerima keterangan lampiran, bukan file asli');

// 3g. Ronde diskusi 1.0.3: tepat satu ronde, hanya broadcast, tanggapan
// berlabel diskusi, TANPA TANGGAPAN dilewati, tanpa rekursi/pemicu ulang.
assert.ok(appJs.includes('async function jalankanRondeDiskusi('), 'harus ada fungsi ronde diskusi');
assert.ok(appJs.includes('members.length > 1 && terjawab >= 2'), 'diskusi hanya untuk broadcast dengan minimal 2 balasan');
assert.ok(appJs.includes('discussion: true'), 'tanggapan diskusi harus berlabel diskusi');
assert.ok(appJs.includes('TANPA TANGGAPAN'), 'anggota tanpa tanggapan dilewati lewat penanda TANPA TANGGAPAN');
const diskusiStart = appJs.indexOf('async function jalankanRondeDiskusi(');
const diskusiBody = appJs.slice(appJs.indexOf('{', diskusiStart) + 1, appJs.indexOf('/* ================= Modal sederhana'));
assert.ok(!diskusiBody.includes('jalankanRondeDiskusi('), 'REGRESI LOOP: ronde diskusi tidak boleh memanggil dirinya sendiri');
assert.strictEqual(appJs.split('jalankanRondeDiskusi(').length - 1, 2, 'ronde diskusi hanya boleh didefinisikan + dipanggil tepat satu kali');

console.log('SEMUA TES FOTO LOLOS: foto PNG 1600x1600 persisten utuh + data URL valid, perkecil ke 256 benar, urutan Simpan-sebelum-tutup-modal terjaga, GPU aktif, Enter grup aman, basis startup polos ala 1.0.0, relay grup: mention + status hidup + catatan belum-menjawab + balasan segera per anggota, lampiran foto/video dengan keterangan relay jujur, ronde diskusi tepat satu kali tanpa loop.');
