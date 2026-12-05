'use strict';
/*
 * Uji TITIK STATUS ANGGOTA (1.0.28) — headless.
 *
 * Bug lapangan 2026-12-04 21:18 (pemilik: "yang online harus
 * hijau"): titik Ariel tetap MERAH padahal jendela akunnya
 * sudah dibuka dan dia aktif membalas di hub. Diagnosis dari
 * kode: warna titik lama HANYA membaca readStatus — hasil uji
 * diri keterbacaan SATU KALI (aplikasi dibuka / ruang pertama
 * dibuka / kalibrasi selesai) yang tidak pernah diperbarui
 * oleh navigasi webview, jadi hasil 'gagal'/'satu' dari momen
 * yang salah (layar awal, sebelum login, chat relay belum
 * dibuka) melekat selamanya; titik juga tidak punya sinyal
 * login sama sekali.
 *
 * Uji ini membuktikan:
 * 1. Fungsi murni titikStatusDariSinyal: semua kombinasi
 *    sinyal -> warna final (ok=hijau, warn=kuning, bad=merah,
 *    mati=abu).
 * 2. Kewajiban sumber: akunDotHtml menghitung dari fungsi
 *    murni itu + liveStatus + sidik jari; segarkanStatusHidup
 *    memakai Relay.waitForInput (sinyal yang sudah ada);
 *    pendengar did-finish-load + did-navigate-in-page
 *    terpasang di ensureWebview; berkas terlindung bebas
 *    logika titik; versi 1.0.28 konsisten.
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

/* ---------- 1. Fungsi murni dari blok berpenanda ---------- */
const start = appJs.indexOf('/*mp-titik-helpers-start*/');
const end = appJs.indexOf('/*mp-titik-helpers-end*/');
assert.ok(start >= 0 && end > start, 'blok helper titik berpenanda harus ada di app.js');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(appJs.slice(start, end) + '\n;globalThis.__titik = { titikStatusDariSinyal };', ctx);
const { titikStatusDariSinyal } = ctx.__titik;
assert.strictEqual(typeof titikStatusDariSinyal, 'function', 'titikStatusDariSinyal harus fungsi');

// Webview belum pernah selesai dimuat -> abu ('mati'), apa pun sinyal lain.
assert.strictEqual(titikStatusDariSinyal(null), 'mati');
assert.strictEqual(titikStatusDariSinyal(undefined), 'mati');
assert.strictEqual(titikStatusDariSinyal({}), 'mati');
assert.strictEqual(titikStatusDariSinyal({ muat: false, login: true, terkunci: true }), 'mati');

// Halaman login / belum login -> merah, walau sidik jari ada.
assert.strictEqual(titikStatusDariSinyal({ muat: true, login: false, terkunci: true }), 'bad');
assert.strictEqual(titikStatusDariSinyal({ muat: true, login: false, terkunci: false }), 'bad');

// Login tapi relay belum terkunci -> kuning.
assert.strictEqual(titikStatusDariSinyal({ muat: true, login: true, terkunci: false }), 'warn');

// Login + relay terkunci -> hijau.
assert.strictEqual(titikStatusDariSinyal({ muat: true, login: true, terkunci: true }), 'ok');

/* ---------- 2. Kewajiban sumber ---------- */
// akunDotHtml memakai fungsi murni + keadaan hidup + sidik jari.
const iDot = appJs.indexOf('function akunDotHtml(m) {');
assert.ok(iDot >= 0, 'akunDotHtml harus ada');
const dotBody = appJs.slice(iDot, appJs.indexOf('\n}\n', iDot));
assert.ok(dotBody.includes('titikStatusDariSinyal({'), 'akunDotHtml harus menghitung warna lewat titikStatusDariSinyal');
assert.ok(dotBody.includes('liveStatus[m.id]'), 'akunDotHtml harus membaca liveStatus');
assert.ok(dotBody.includes('sidikJariCalib(calibOf(m.id))'), 'akunDotHtml harus membaca kunci sidik jari');
assert.ok(!dotBody.includes('readStatus'), 'akunDotHtml TIDAK boleh lagi membaca readStatus (akar titik basi)');

// Penyegar keadaan hidup memakai sinyal yang sudah ada.
const iSegar = appJs.indexOf('async function segarkanStatusHidup(m) {');
assert.ok(iSegar >= 0, 'segarkanStatusHidup harus ada');
const segarBody = appJs.slice(iSegar, appJs.indexOf('\n}\n', iSegar));
assert.ok(segarBody.includes('Relay.waitForInput'), 'segarkanStatusHidup harus memakai Relay.waitForInput (kolom ketik kalibrasi = bukti login)');
assert.ok(segarBody.includes('liveStatus[m.id] = { muat: true, login }'), 'segarkanStatusHidup harus menulis liveStatus');
assert.ok(segarBody.includes('renderSidebar()'), 'segarkanStatusHidup harus menggambar ulang sidebar saat login berubah');

// Pendengar navigasi terpasang saat webview dibuat.
assert.ok(appJs.includes("wv.addEventListener('did-finish-load', segar);"), 'ensureWebview harus memasang did-finish-load');
assert.ok(appJs.includes("wv.addEventListener('did-navigate-in-page', segar);"), 'ensureWebview harus memasang did-navigate-in-page (SPA tidak memuat ulang)');

// Berkas terlindung bebas logika titik status.
[relayJs, mainJs, preloadJs, storeJs].forEach((src, i) => {
  assert.ok(!src.includes('titikStatusDariSinyal') && !src.includes('liveStatus'),
    'berkas terlindung #' + i + ' tidak boleh memuat logika titik status');
});

// Versi konsisten.
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version, '1.0.34', 'package.json harus versi 1.0.34');
assert.ok(html.includes('v1.0.34'), 'footer sidebar harus v1.0.34');
assert.ok(appJs.includes('Muse Productive v1.0.34'), 'label diagnostik harus v1.0.34');

console.log('SEMUA TES TITIK LOLOS: fungsi murni titikStatusDariSinyal (belum termuat -> mati/abu; halaman login -> bad/merah; login tanpa sidik jari -> warn/kuning; login + terkunci -> ok/hijau); akunDotHtml dari liveStatus + sidik jari (readStatus tidak lagi penentu warna); segarkanStatusHidup via Relay.waitForInput + renderSidebar saat berubah; pendengar did-finish-load + did-navigate-in-page di ensureWebview; berkas terlindung bersih; versi 1.0.28.');
