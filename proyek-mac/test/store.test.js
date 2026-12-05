'use strict';
/* Uji headless untuk lapisan penyimpanan lokal (src/store.js). */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store, FILE_NAME } = require('../src/store');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-test-'));
const store = new Store(dir);

// 1. Muat pertama kali -> data bibit terpasang & tersimpan ke disk
const data = store.load();
assert.strictEqual(data.members.length, 5, 'harus ada 5 anggota');
assert.deepStrictEqual(
  data.members.map((m) => m.name),
  ['Luna Maya', 'Ariel Tatum', 'Wulan Guritno', 'Mika Tambayong', 'Manohara'],
  'urutan nama anggota harus sesuai ketetapan pemilik'
);
assert.deepStrictEqual(
  data.members.map((m) => m.role),
  ['Riset & angka', 'Visual & dunia 3D', 'Suara & narasi', 'QC / tukang cek', 'Naskah & cerita'],
  'peran anggota harus sesuai'
);
assert.strictEqual(data.groups.length, 1, 'harus ada 1 grup awal');
assert.strictEqual(data.groups[0].memberIds.length, 5, 'grup awal berisi kelima anggota');
assert.strictEqual(data.messages.length, 5, 'ronde 1 berisi 5 pesan');
assert.ok(data.messages[0].body.includes('Luna Maya'), 'pesan pertama dari Luna Maya');
assert.ok(data.messages[3].body.includes('benchmark'), 'pesan QC menyebut benchmark');
assert.ok(fs.existsSync(path.join(dir, FILE_NAME)), 'file JSON harus tercipta');

// 2. Tambah pesan -> id berurutan, tersimpan, terbaca lagi dari disk
const msg = store.addMessage(data, { groupId: 1, senderType: 'owner', memberId: null, body: 'Halo semuanya' });
assert.strictEqual(msg.id, 6, 'id pesan baru harus 6');
store.save(data);
const ulang = new Store(dir).load();
assert.strictEqual(ulang.messages.length, 6, 'setelah muat ulang harus 6 pesan');
assert.strictEqual(ulang.messages[5].body, 'Halo semuanya');

// 3. Kalibrasi tersimpan & terbaca lagi
ulang.calibrations['1'] = { input: '#kotak', send: '#kirim', reply: '.balon', at: Date.now() };
new Store(dir).save(ulang);
const ketiga = new Store(dir).load();
assert.strictEqual(ketiga.calibrations['1'].reply, '.balon', 'kalibrasi harus persisten');

// 4. Nama/peran/warna bisa diganti & foto profil tersimpan lokal
assert.strictEqual(ketiga.members[0].photo, null, 'foto bawaan harus null (avatar huruf)');
ketiga.members[0].name = 'Luna M.';
ketiga.members[0].role = 'Riset';
ketiga.members[0].photo = 'data:image/jpeg;base64,AAAA';
new Store(dir).save(ketiga);
const keempat = new Store(dir).load();
assert.strictEqual(keempat.members[0].name, 'Luna M.', 'nama baru harus persisten');
assert.strictEqual(keempat.members[0].photo, 'data:image/jpeg;base64,AAAA', 'foto harus persisten');
keempat.members[0].photo = null;
new Store(dir).save(keempat);
assert.strictEqual(new Store(dir).load().members[0].photo, null, 'lepas foto harus persisten');

// 5. File rusak -> jatuh ke data bibit, tidak crash
fs.writeFileSync(path.join(dir, FILE_NAME), '{rusak', 'utf8');
const pulih = new Store(dir).load();
assert.strictEqual(pulih.members.length, 5, 'file rusak harus pulih ke bibit');

// 6. Kamera diagnostik (1.0.8): writeDiag menulis berkas teks ke
// folder data yang sama; nama disanitasi ke basename polos — jalur
// relatif tidak bisa membawa berkas keluar dari folder data.
const berkas = store.writeDiag('panen-gagal-luna-maya-2026-12-03T14-00-00.txt', 'isi diagnostik');
assert.ok(fs.existsSync(berkas), 'berkas diagnostik harus tertulis');
assert.strictEqual(fs.readFileSync(berkas, 'utf8'), 'isi diagnostik', 'isi berkas diagnostik harus utuh');
assert.strictEqual(path.dirname(berkas), dir, 'berkas diagnostik harus di folder data aplikasi');
const jahat = store.writeDiag('../../kabur.txt', 'x');
assert.strictEqual(path.dirname(jahat), dir, 'nama berkas jahat harus disanitasi tetap di folder data');
assert.ok(fs.existsSync(path.join(dir, 'kabur.txt')), 'berkas hasil sanitasi harus tertulis di folder data');

// 7. Profil Bos (1.0.12): bidang owner.photo ada di bibit (null),
// nama/foto/warna Bos tersimpan persisten di file data yang sama,
// dan file data LAMA yang owner-nya tanpa bidang photo tetap
// terbaca (nama "Pian", tanpa foto — bukan crash, bukan bibit ulang).
assert.strictEqual(data.owner.name, 'Pian', 'nama bawaan Bos harus Pian');
assert.strictEqual(data.owner.photo, null, 'foto bawaan Bos harus null (avatar huruf)');
const dataBos = new Store(dir).load();
dataBos.owner.name = 'Pian Septian';
dataBos.owner.color = '#3e7cb1';
dataBos.owner.photo = 'data:image/jpeg;base64,BBBB';
new Store(dir).save(dataBos);
const bosUlang = new Store(dir).load();
assert.strictEqual(bosUlang.owner.name, 'Pian Septian', 'nama tampil Bos harus persisten');
assert.strictEqual(bosUlang.owner.color, '#3e7cb1', 'warna avatar Bos harus persisten');
assert.strictEqual(bosUlang.owner.photo, 'data:image/jpeg;base64,BBBB', 'foto Bos harus persisten');
const dirLama = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-test-lama-'));
fs.writeFileSync(path.join(dirLama, FILE_NAME), JSON.stringify({
  version: 1,
  settings: { museUrl: 'https://muse.ai/' },
  owner: { name: 'Pian', role: 'Bos / pemilik', color: '#2f5233' },
  members: [], groups: [], messages: [], calibrations: {}
}), 'utf8');
const dataLama = new Store(dirLama).load();
assert.strictEqual(dataLama.owner.name, 'Pian', 'file data lama: nama Bos tetap terbaca');
assert.ok(!dataLama.owner.photo, 'file data lama: owner tanpa bidang photo terbaca sebagai tanpa foto');
fs.rmSync(dirLama, { recursive: true, force: true });

fs.rmSync(dir, { recursive: true, force: true });
console.log('SEMUA TES LOLOS: bibit 5 anggota/1 grup/5 pesan, tambah pesan persisten, kalibrasi persisten, ganti nama/foto persisten, pulih dari file rusak, writeDiag kamera diagnostik tertulis + nama disanitasi, profil Bos persisten (nama/foto/warna) + file data lama tanpa foto Bos tetap terbaca.');
