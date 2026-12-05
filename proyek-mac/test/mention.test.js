'use strict';
/*
 * Uji popup saran mention composer grup (1.0.5) — headless.
 *
 * Bukti lapangan: pemilik mengetik "@Mika" di composer grup dan daftar
 * saran anggota TIDAK tampil sama sekali. Akarnya: fitur popup itu
 * belum pernah ada — yang ada hanya parseMentionTargets (bekerja saat
 * pesan terkirim) dan teks placeholder "(@ untuk mention)". Tidak ada
 * elemen popup di HTML, tidak ada CSS, tidak ada pendengar 'input'.
 *
 * Uji ini membuktikan obatnya:
 * 1. Helper murni mentionQueryAt + filterMentionMembers (diekstrak
 *    dari blok berpenanda di app.js, dijalankan di vm) berperilaku
 *    benar: token "@" aktif terdeteksi di awal/di tengah teks, "@"
 *    pada email tertolak, query tersaring + yang diawali query
 *    didahulukan.
 * 2. Regresi sumber: elemen #mention-popup ada di index.html, gaya
 *    .mention-popup/.mention-item ada di styles.css, pendengar
 *    keydown mention (panah + Enter-pilih + stopImmediatePropagation)
 *    terdaftar di app.js SEBELUM pendengar Enter=kirim (kalau tidak,
 *    Enter akan mengirim pesan, bukan memilih anggota), pendengar
 *    'input' memanggil updateMentionPopup, dan pilihMention menulis
 *    mention terformat "@Nama ".
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');

/* ---------- 1. Helper murni dari blok berpenanda ---------- */
const start = appJs.indexOf('/*mp-mention-helpers-start*/');
const end = appJs.indexOf('/*mp-mention-helpers-end*/');
assert.ok(start >= 0 && end > start, 'blok helper mention berpenanda harus ada di app.js');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(appJs.slice(start, end), ctx);
const { mentionQueryAt, filterMentionMembers } = ctx;
assert.strictEqual(typeof mentionQueryAt, 'function', 'mentionQueryAt harus ada');
assert.strictEqual(typeof filterMentionMembers, 'function', 'filterMentionMembers harus ada');

// Hasil mentionQueryAt lahir di realm vm (prototipenya beda realm),
// jadi dibandingkan per bidang, bukan deepStrictEqual pada objeknya.
function assertQuery(actual, start, query, pesan) {
  assert.ok(actual && typeof actual === 'object', pesan + ' — harusnya objek, dapat: ' + actual);
  assert.strictEqual(actual.start, start, pesan + ' — start');
  assert.strictEqual(actual.query, query, pesan + ' — query');
}
assertQuery(mentionQueryAt('@', 1), 0, '', '"@" polos di awal = token aktif, query kosong');
assertQuery(mentionQueryAt('@Mi', 3), 0, 'Mi', 'query mengikuti huruf sesudah @');
assertQuery(mentionQueryAt('halo @Mi', 8), 5, 'Mi', 'mention di tengah kalimat terdeteksi');
assertQuery(mentionQueryAt('kata @', 6), 5, '', '"@" sesudah spasi di akhir = token aktif');
assertQuery(mentionQueryAt('@Mika lalu', 5), 0, 'Mika', 'kursor di tengah token tetap terdeteksi');
assert.strictEqual(mentionQueryAt('halo semua', 10), null, 'tanpa @ tidak ada token mention');
assert.strictEqual(mentionQueryAt('email@x', 7), null, '"@" menempel kata (email) bukan mention');
assert.strictEqual(mentionQueryAt('@Mi ka', 6), null, 'query berisi spasi = token sudah selesai, bukan mention aktif');
assert.strictEqual(mentionQueryAt('', 0), null, 'teks kosong tidak ada mention');

const MEMBERS = [
  { name: 'Luna Maya' }, { name: 'Ariel Tatum' }, { name: 'Dian Sastro' },
  { name: 'Mika Tambayong' }, { name: 'Manohara' }
];
assert.strictEqual(filterMentionMembers(MEMBERS, '').length, 5, 'query kosong menampilkan semua anggota');
assert.deepStrictEqual(filterMentionMembers(MEMBERS, 'mi').map((m) => m.name), ['Mika Tambayong'], '"mi" menyaring ke Mika');
assert.deepStrictEqual(filterMentionMembers(MEMBERS, 'MI').map((m) => m.name), ['Mika Tambayong'], 'penyaringan tidak peka huruf besar/kecil');
assert.deepStrictEqual(
  filterMentionMembers(MEMBERS, 'ma').map((m) => m.name),
  ['Manohara', 'Luna Maya'],
  'yang namanya diawali query didahulukan, sisanya mengikuti');
assert.deepStrictEqual(filterMentionMembers(MEMBERS, 'zzz'), [], 'query tanpa kecocokan = daftar kosong (popup tertutup)');

/* ---------- 2. Regresi sumber: popup benar-benar terpasang ---------- */
assert.ok(html.includes('id="mention-popup"'), 'index.html harus punya elemen #mention-popup di composer');
assert.ok(css.includes('.mention-popup'), 'styles.css harus punya gaya .mention-popup');
assert.ok(css.includes('.mention-item'), 'styles.css harus punya gaya .mention-item');
assert.ok(appJs.includes('function updateMentionPopup('), 'app.js harus punya updateMentionPopup');
assert.ok(appJs.includes('function pilihMention('), 'app.js harus punya pilihMention');
assert.ok(appJs.includes("addEventListener('input', updateMentionPopup)"), "composer harus mendengar 'input' untuk memunculkan popup");
assert.ok(appJs.includes("'@' + member.name + ' '"), 'pilihMention harus menulis mention terformat "@Nama "');

const idxMentionKeys = appJs.indexOf("e.key === 'ArrowDown'");
const idxSendKeys = appJs.indexOf("e.key !== 'Enter' || e.shiftKey");
assert.ok(idxMentionKeys >= 0, 'pendengar keydown mention (panah) harus ada');
assert.ok(idxSendKeys >= 0, 'pendengar keydown Enter=kirim harus ada');
assert.ok(idxMentionKeys < idxSendKeys, 'pendengar mention WAJIB terdaftar sebelum pendengar Enter=kirim, kalau tidak Enter mengirim pesan bukan memilih anggota');
const mentionKeysBody = appJs.slice(idxMentionKeys, idxSendKeys);
assert.ok(mentionKeysBody.includes('stopImmediatePropagation'), 'Enter saat popup terbuka harus menghentikan pendengar kirim');
assert.ok(mentionKeysBody.includes("e.key === 'Escape'"), 'Esc harus menutup popup');
assert.ok(appJs.includes('closeMentionPopup();\n  stagedAttachment'), 'popup harus ditutup sesudah pesan terkirim (kirimGrup)');

console.log('SEMUA TES MENTION LOLOS: helper mentionQueryAt mendeteksi token "@" aktif (awal/tengah teks, kursor di tengah token) dan menolak email + query berspasi; filterMentionMembers menyaring tanpa peka huruf dan mendahulukan nama yang diawali query; elemen #mention-popup + gaya CSS terpasang; pendengar keydown mention (panah/Enter-pilih/Esc) terdaftar SEBELUM Enter=kirim dengan stopImmediatePropagation; composer mendengar input; pilihMention menulis "@Nama " terformat; popup ditutup sesudah kirim.');
