'use strict';
/*
 * Uji panel geser jendela agen (1.0.24) — headless.
 *
 * Perintah pemilik (dengan tangkapan layar panel): lebar panel
 * tetap tidak cukup — pemilik mau mengaturnya SENDIRI dari
 * dalam aplikasi ("buat biar bisa aku yg atur dong di dalam
 * aplikasi lebar kecilnya") dan isi chat ubin harus terbaca.
 * Uji ini membuktikan:
 * 1. Elemen pembatas #panel-splitter ada di #main, gayanya
 *    terpasang, dan ia tampil HANYA saat panel terparkir
 *    (pemilih saudara umum sesudah #view-akun.hidden) — di
 *    ruang akun penuh tidak ada pembatas yang menggantung.
 * 2. Lebar panel hidup di var(--panel-w, 330px): BAWAAN persis
 *    330px (lebar semula yang diminta pemilik), panel memakai
 *    variabel itu sebagai flex-basis, dan ubin 1.0.22 utuh
 *    (flex 1 0 240px + min-height 240px + tumpukan bisa
 *    di-scroll + interaktif penuh) — menyeret lebih lebar
 *    membuat webview mengalir ulang, bukan menggepeng.
 * 3. Logika lebar di app.js: tetapan rentang waras (min 260,
 *    langit-langit 1100; batas atas hidup min(1100, 55%
 *    lebar jendela) sejak 1.0.27) + bawaan 330; lebar
 *    tersimpan dibaca dari
 *    settings.panelWidth dan diterapkan saat mulai; seretan
 *    menerapkan variabel secara hidup dan MENYIMPAN ke
 *    settings.panelWidth + save() saat lepas (selamat dari
 *    mulai ulang); selama menyeret webview tidak menelan
 *    pointer (kelas mp-dragging).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');

/* ---------- 1. Elemen + gaya pembatas ---------- */
assert.ok(html.includes('id="panel-splitter"'), 'index.html harus punya elemen #panel-splitter di #main');
assert.ok(css.includes('#panel-splitter'), 'styles.css harus punya gaya #panel-splitter');
assert.ok(
  css.includes('#view-akun.hidden ~ #panel-splitter'),
  'pembatas hanya tampil saat panel terparkir (pemilih saudara umum #view-akun.hidden ~ #panel-splitter)');
const iSp = css.indexOf('#panel-splitter {');
const blokSp = css.slice(iSp, css.indexOf('}', iSp));
assert.ok(/display:\s*none/.test(blokSp), 'pembatas bawaan tersembunyi — muncul hanya lewat pemilih panel terparkir');
assert.ok(/cursor:\s*ew-resize/.test(blokSp), 'pembatas harus ber-kursor ew-resize (isyarat seret horizontal)');
assert.ok(/order:\s*2/.test(blokSp), 'pembatas duduk di order 2, di antara tampilan utama (1) dan panel (3)');
assert.ok(css.includes('body.mp-dragging webview'), 'selama menyeret, webview tidak boleh menelan pointer (aturan body.mp-dragging)');

/* ---------- 2. Lebar variabel, bawaan 330, ubin utuh ---------- */
assert.ok(css.includes(':root { --panel-w: 330px; }'), 'variabel --panel-w harus berakar dengan bawaan 330px');
const iPanel = css.indexOf('#view-akun.hidden {');
const blokPanel = css.slice(iPanel, css.indexOf('}', iPanel));
assert.ok(/flex:\s*0 0 var\(--panel-w, 330px\)/.test(blokPanel), 'panel harus flex: 0 0 var(--panel-w, 330px) — lebar variabel, bawaan 330px');
assert.ok(/order:\s*3/.test(blokPanel), 'panel bergeser ke order 3 (pembatas di order 2)');
const iTumpuk = css.indexOf('#view-akun.hidden #webview-stack {');
const blokTumpuk = css.slice(iTumpuk, css.indexOf('}', iTumpuk));
assert.ok(/overflow-y:\s*auto/.test(blokTumpuk), 'tumpukan ubin tetap bisa di-scroll vertikal');
const iUbin = css.indexOf('#view-akun.hidden #webview-stack webview {');
const blokUbin = css.slice(iUbin, css.indexOf('}', iUbin));
assert.ok(/flex:\s*1 0 240px/.test(blokUbin) && /min-height:\s*240px/.test(blokUbin), 'ubin tetap flex 1 0 240px + min-height 240px (tinggi baca 1.0.22)');
assert.ok(/pointer-events:\s*auto/.test(blokUbin), 'ubin tetap interaktif penuh');

/* ---------- 3. Logika lebar di app.js ---------- */
assert.ok(appJs.includes('const PANEL_LEBAR_MIN = 260;'), 'batas bawah lebar panel harus 260px');
assert.ok(appJs.includes('const PANEL_LEBAR_MAKS = 1100;'), 'langit-langit lebar panel harus 1100px (1.0.27; batas atas hidup = min(1100, 55% lebar jendela) lewat panelLebarMaks)');
assert.ok(appJs.includes('function panelLebarMaks('), 'app.js harus punya penghitung batas atas hidup panelLebarMaks');
assert.ok(appJs.includes('function panelKlemLebar('), 'app.js harus punya pengklem lebar panelKlemLebar');
assert.ok(appJs.includes('const PANEL_LEBAR_BAWAAN = 330;'), 'lebar bawaan panel harus 330px (lebar semula)');
assert.ok(appJs.includes('function panelLebarTersimpan('), 'app.js harus punya pembaca lebar tersimpan');
assert.ok(appJs.includes('state.settings.panelWidth'), 'lebar harus dibaca dari settings.panelWidth di file data yang sama');
assert.ok(appJs.includes("document.documentElement.style.setProperty('--panel-w'"), 'lebar harus diterapkan ke variabel CSS --panel-w');
assert.ok(appJs.includes('terapkanLebarPanel(panelLebarTersimpan())'), 'init harus menerapkan lebar tersimpan saat aplikasi mulai');
assert.ok(appJs.includes('function ikatPembatasPanel('), 'app.js harus punya pengikat seret pembatas');
assert.ok(appJs.includes("sp.addEventListener('pointerdown'"), 'pembatas harus mendengar pointerdown');
assert.ok(appJs.includes("window.addEventListener('pointermove', gerak)"), 'seretan harus mengikuti pointermove di jendela (tidak putus di tepi elemen)');
assert.ok(appJs.includes("window.addEventListener('pointerup', lepas)"), 'seretan harus berakhir di pointerup');
const iIkat = appJs.indexOf('function ikatPembatasPanel(');
const blokIkat = appJs.slice(iIkat, appJs.indexOf('/* ================= Ikat tombol', iIkat));
assert.ok(blokIkat.includes('const lepas = (ev) => {'), 'pengikat harus punya penangan lepas seretan');
assert.ok(blokIkat.includes('state.settings.panelWidth = w;'), 'saat seretan lepas, lebar akhir harus ditulis ke settings.panelWidth');
assert.ok(blokIkat.includes('save();'), 'saat seretan lepas, lebar harus disimpan (save) supaya selamat dari mulai ulang');
assert.ok(appJs.includes("document.body.classList.add('mp-dragging')"), 'selama menyeret kelas mp-dragging harus terpasang');
assert.ok(appJs.includes('ikatPembatasPanel();'), 'pengikat pembatas harus dipanggil dari bind()');

console.log('SEMUA TES PANEL LOLOS: #panel-splitter ada di #main + tampil hanya saat panel terparkir (saudara umum sesudah #view-akun.hidden, order 2, kursor ew-resize); lebar panel = var(--panel-w, 330px) dengan bawaan persis 330px dan panel di order 3; ubin 1.0.22 utuh (240px, scroll, interaktif); logika app.js lengkap (rentang min 260 + batas atas hidup min(1100, 55% lebar jendela) sejak 1.0.27, bawaan 330, baca settings.panelWidth saat init, seret hidup lewat pointermove jendela, simpan settings.panelWidth + save() saat lepas, webview tidak menelan pointer selama menyeret).');
