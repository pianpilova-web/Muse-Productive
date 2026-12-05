'use strict';
/*
 * Logika tampilan Muse Productive.
 * State aplikasi (anggota, grup, pesan, kalibrasi) dimuat dari file JSON
 * lokal lewat jembatan preload, dan disimpan kembali setiap ada perubahan.
 * Tiap anggota dirender sebagai <webview> dengan partisi persisten
 * sendiri-sendiri — satu akun Muse beneran per anggota.
 */

let state = null;
let currentView = 'beranda'; // 'beranda' | 'akun' | 'grup'
let currentMemberId = null;
let currentGroupId = null;
let relayBusy = false;
const webviews = {}; // memberId -> elemen <webview>
/* Hasil uji diri keterbacaan per anggota (1.0.8; 'satu' ditambah
 * 1.0.9): 'ok' | 'satu' | 'gagal' | 'cek'. */
const readStatus = {};
/* Keadaan HIDUP webview per anggota (1.0.28): { muat, login } —
 * diisi segarkanStatusHidup() tiap webview selesai memuat /
 * bernavigasi; penentu warna titik status sidebar (lihat
 * akunDotHtml). Entri absen = webview belum pernah selesai
 * dimuat sesi ini. */
const liveStatus = {};

const $ = (sel) => document.querySelector(sel);

const PALETTE = ['#e4572e', '#0e7c86', '#d9930d', '#7c4d9e', '#b83a6e', '#3e7cb1', '#5aa469', '#c04b7a'];

function initials(name) {
  return name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}
function memberById(id) { return state.members.find((m) => m.id === id); }
function avatarInner(m) {
  if (m && m.photo) return '<img class="avatar-photo" src="' + m.photo + '" alt="">';
  return esc(initials(m ? m.name : '?'));
}
function avatarStyle(m) {
  return m && m.photo ? 'background:transparent' : 'background:' + (m ? m.color : '#555');
}
function setAvatarEl(el, m) {
  el.style.background = m && m.photo ? 'transparent' : (m ? m.color : '#555');
  el.innerHTML = avatarInner(m);
}
function groupById(id) { return state.groups.find((g) => g.id === id); }
function calibOf(memberId) { return state.calibrations[String(memberId)] || null; }
function isCalibrated(memberId) {
  const c = calibOf(memberId);
  return !!(c && c.input && c.send && c.reply);
}
/*
 * STATUS SIDIK JARI CHAT (1.0.14; makna diturunkan 1.0.15) —
 * satu-satunya penilai kunci percakapan di sisi tampilan
 * adalah Relay.fingerprintFromCalib (definisi tunggal di
 * relay.js): kalibrasi punya sidik jari bila fingerprint
 * tersimpan (atau, untuk kalibrasi yang ditulis alur
 * kunci/kalibrasi 1.0.14+ saat penangkapannya berhasil,
 * anchorText ikut tersimpan). Kalibrasi warisan murni TIDAK
 * punya keduanya — file datanya hanya menyimpan selector
 * { input, send, reply, at }; teks jangkar tidak pernah
 * tersimpan (temuan bentuk data, bukti lapangan ronde
 * 00:17) — jadi status "belum ada" untuk akun warisan adalah
 * keadaan normal sampai sidik jarinya tertangkap dari DOM
 * hidup (uji diri otomatis / tombol kunci / penyiapan
 * panen). Kunci URL 1.0.12/1.0.13 MATI: situs Muse tidak
 * mengubah URL saat percakapan dibuka (bukti screenshot
 * 23:43 — chat terbuka penuh, URL tetap akar), jadi bidang
 * URL warisan di file data diabaikan total di sini.
 */
function sidikJariCalib(c) {
  if (typeof Relay === 'undefined' || !Relay || typeof Relay.fingerprintFromCalib !== 'function') return null;
  return Relay.fingerprintFromCalib(c || null);
}
function statusRelayTeks(m) {
  if (!isCalibrated(m.id)) return 'Belum dikalibrasi';
  const fp = sidikJariCalib(calibOf(m.id));
  if (fp) return 'Relay dikonfigurasi · Chat terkunci (sidik jari)';
  return 'Relay dikonfigurasi · sidik jari belum ada — tertangkap otomatis saat chat relay-nya terbuka di ruang akunnya (relay tetap mengantar)';
}
function fmtTime(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + '.' + String(d.getMinutes()).padStart(2, '0');
}
function save() { window.api.saveData(state); }
function esc(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function nextId(items) { return items.reduce((max, x) => Math.max(max, x.id || 0), 0) + 1; }
function addMessageToState(msg) {
  const full = Object.assign({ verified: false, round: 1, ts: Date.now() }, msg, { id: nextId(state.messages) });
  state.messages.push(full);
  return full;
}

/* ================= Navigasi ================= */
function showView(name) {
  currentView = name;
  $('#view-beranda').classList.toggle('hidden', name !== 'beranda');
  $('#view-akun').classList.toggle('hidden', name !== 'akun');
  $('#view-grup').classList.toggle('hidden', name !== 'grup');
  $('#nav-beranda').classList.toggle('active', name === 'beranda');
  document.querySelectorAll('#member-list .side-item').forEach((el) => {
    el.classList.toggle('active', name === 'akun' && Number(el.dataset.memberId) === currentMemberId);
  });
  document.querySelectorAll('#group-list .side-item').forEach((el) => {
    el.classList.toggle('active', name === 'grup' && Number(el.dataset.groupId) === currentGroupId);
  });
}

/* ================= Render: sidebar ================= */
function renderSidebar() {
  const ml = $('#member-list');
  ml.innerHTML = '';
  state.members.forEach((m) => {
    const btn = document.createElement('button');
    btn.className = 'side-item';
    btn.dataset.memberId = m.id;
    btn.innerHTML =
      '<span class="avatar" style="' + avatarStyle(m) + '">' + avatarInner(m) + '</span>' +
      '<span class="grow">' + esc(m.name) + '<span class="sub">' + esc(m.role) + '</span></span>' +
      akunDotHtml(m);
    btn.addEventListener('click', () => openMember(m.id));
    const rm = document.createElement('span');
    rm.className = 'remove-btn';
    rm.textContent = '−';
    rm.title = 'Keluarkan akun dari aplikasi (sesi login di perangkat tidak ikut terhapus)';
    rm.addEventListener('click', (e) => { e.stopPropagation(); confirmRemoveMember(m); });
    btn.appendChild(rm);
    ml.appendChild(btn);
    // Label ubin panel (1.0.21) ikut nama tampil terbaru.
    const wvLabel = document.getElementById('wv-label-' + m.id);
    if (wvLabel) wvLabel.textContent = m.name;
  });

  const gl = $('#group-list');
  gl.innerHTML = '';
  state.groups.forEach((g) => {
    const btn = document.createElement('button');
    btn.className = 'side-item';
    btn.dataset.groupId = g.id;
    btn.innerHTML = '<span class="group-icon" style="width:30px;height:30px;flex-basis:30px;font-size:14px">◎</span>' +
      '<span class="grow">' + esc(g.name) + '</span>';
    btn.addEventListener('click', () => openGroup(g.id));
    gl.appendChild(btn);
  });
  renderSlotKetersediaan();
}

/* ================= Render: beranda ================= */
function renderHome() {
  $('#member-count').textContent = state.members.length + ' akun';
  const wrap = $('#member-cards');
  wrap.innerHTML = '';
  state.members.forEach((m) => {
    const card = document.createElement('button');
    card.className = 'member-card';
    card.style.background = m.color + '2e';
    card.style.borderColor = m.color + '88';
    card.innerHTML =
      '<span class="mc-top"><span class="avatar large" style="' + avatarStyle(m) + '">' + avatarInner(m) + '</span>' +
      '<span class="mc-name">' + esc(m.name) + '</span></span>' +
      '<span class="mc-foot"><span class="mc-status">' + statusRelayTeks(m) + '</span>' +
      '<span class="mc-edit" title="Ganti nama, peran, dan warna akun ini">Atur ⚙</span></span>' +
      '<div class="mc-role">' + esc(m.role) + '</div>';
    card.addEventListener('click', () => openMember(m.id));
    card.querySelector('.mc-edit').addEventListener('click', (e) => {
      e.stopPropagation();
      promptEditMember(m);
    });
    wrap.appendChild(card);
  });

  const gw = $('#group-cards');
  gw.innerHTML = '';
  state.groups.forEach((g) => {
    const count = state.messages.filter((x) => x.groupId === g.id).length;
    const card = document.createElement('button');
    card.className = 'group-card';
    card.innerHTML = '<span class="group-icon">◎</span><span><span class="gc-name">' + esc(g.name) +
      '</span><span class="gc-meta" style="display:block">' + g.memberIds.length + ' anggota · ' + count + ' pesan</span></span>';
    card.addEventListener('click', () => openGroup(g.id));
    gw.appendChild(card);
  });
}

/* ================= Ruang akun (webview) ================= */
function ensureWebview(member) {
  if (webviews[member.id]) return webviews[member.id];
  const wv = document.createElement('webview');
  wv.setAttribute('partition', 'persist:mp-akun-' + member.id);
  wv.setAttribute('allowpopups', '');
  // ANTI-BEKU LATAR (1.0.11) — hipotesis akar tunggal berkas
  // lapangan 1.0.10: webview anggota yang tersembunyi di latar
  // di-throttle/dibekukan Chromium (DOM berhenti diperbarui,
  // executeJavaScript menggantung/memantul DOM basi), sementara
  // ruang Manohara yang paling sering terlihat justru LOLOS.
  // backgroundThrottling=false meminta Chromium TIDAK men-throttle
  // halaman webview ini walau tersembunyi; main.js menambah
  // setBackgroundThrottling(false) per webContents + powerSaveBlocker.
  wv.setAttribute('webpreferences', 'backgroundThrottling=false');
  wv.src = state.settings.museUrl;
  wv.addEventListener('dom-ready', () => { wv.dataset.mpReady = '1'; });
  // Jembatan sinyal pengamat hidup (1.0.8): pengamat MutationObserver
  // di halaman anggota meneriakkan "MP-SINYAL-PANEN" lewat console;
  // event console-message webview meneruskannya ke Relay.noteSignal,
  // yang membangunkan pemanen saat itu juga (bukan menunggu polling).
  wv.addEventListener('console-message', (e) => {
    const msg = e && typeof e.message === 'string' ? e.message : '';
    if (msg.indexOf('MP-SINYAL-PANEN') === 0 && window.Relay) Relay.noteSignal(wv);
  });
  // Status hidup titik sidebar (1.0.28): tiap halaman selesai
  // dimuat atau SPA bernavigasi di tempat, segarkan keadaan
  // login webview ini dari DOM hidupnya — titik tidak lagi
  // membaca hasil uji diri satu-kali yang bisa basi.
  const segar = () => segarkanStatusHidup(member);
  wv.addEventListener('did-finish-load', segar);
  wv.addEventListener('did-navigate-in-page', segar);
  // Label ubin panel jendela agen (1.0.21): tampil hanya saat
  // #view-akun terparkir jadi panel (CSS .wv-label) — penanda
  // ubin webview ini milik siapa. Murni pemasangan tampilan;
  // relay tidak pernah membaca elemen ini.
  const label = document.createElement('div');
  label.className = 'wv-label';
  label.id = 'wv-label-' + member.id;
  label.textContent = member.name;
  $('#webview-stack').appendChild(label);
  $('#webview-stack').appendChild(wv);
  webviews[member.id] = wv;
  return wv;
}

function openMember(id) {
  currentMemberId = id;
  const m = memberById(id);
  if (!m) return;
  ensureWebview(m);
  Object.entries(webviews).forEach(([mid, wv]) => {
    wv.classList.toggle('active', Number(mid) === id);
  });
  setAvatarEl($('#akun-avatar'), m);
  $('#akun-name').textContent = m.name;
  $('#akun-role').textContent = m.role;
  updateAkunStatus();
  if (readStatus[m.id] === undefined) cekDiriAnggota(m); // uji diri 1.0.8 saat ruang dibuka
  $('#cal-banner').classList.add('hidden');
  showView('akun');
}

function updateAkunStatus() {
  const badge = $('#akun-status');
  if (currentMemberId == null) return;
  const m = memberById(currentMemberId);
  if (!m) return;
  // Status sidik jari chat: ketiadaan sidik jari harus
  // terlihat di sini (ia menentukan apakah panen dijaga
  // sidik jari), walau sejak 1.0.15 ia TIDAK lagi
  // menghentikan jalur relay. Teksnya dari statusRelayTeks
  // — sumber yang sama dengan kartu beranda.
  badge.textContent = statusRelayTeks(m);
  badge.classList.toggle('ok', isCalibrated(currentMemberId));
}

/*
 * TITIK STATUS ANGGOTA (1.0.28) — DIAGNOSIS bug lapangan
 * 2026-12-04 21:18 (pemilik: "yang online harus hijau";
 * kasusnya: titik Ariel tetap MERAH padahal jendela akunnya
 * sudah dibuka dan dia aktif membalas di hub).
 *
 * Akar masalahnya: warna titik lama HANYA membaca readStatus
 * — hasil UJI DIRI keterbacaan (cekDiriAnggota, 1.0.8) yang
 * berjalan SATU KALI per pemicu (aplikasi dibuka, ruang akun
 * pertama dibuka, kalibrasi selesai) dan tidak pernah
 * diperbarui oleh keadaan webview sesudahnya. Uji diri itu
 * menilai "snapshot daftar pesan terbaca >= 2 baris" pada
 * momen acak: bila kebetulan berjalan saat webview masih di
 * layar awal/daftar obrolan, sebelum login tuntas, atau
 * sebelum chat relay dibuka, hasilnya 'gagal'/'satu' dan
 * MELEKAT — tidak ada pendengar navigasi yang menghitung
 * ulang, jadi titik bisa merah/kuning selamanya walau akunnya
 * hidup, login, dan sedang membalas. Titik juga tidak punya
 * sinyal login sama sekali.
 *
 * Obatnya: warna titik kini dihitung dari KEADAAN HIDUP
 * webview pada saat render, disimpan di liveStatus dan
 * disegarkan oleh segarkanStatusHidup() tiap webview selesai
 * memuat (did-finish-load) atau bernavigasi di tempat
 * (did-navigate-in-page — situs Muse SPA tidak memuat ulang
 * saat percakapan dibuka), serta terbaca ulang tiap render
 * sidebar (kunci sidik jari berubah -> render yang sudah ada
 * di jalur kalibrasi/kunci/uji diri menggambar ulang titik).
 * Sinyal login memakai yang sudah ada: Relay.waitForInput
 * membuktikan kolom ketik kalibrasi hadir di DOM = halaman
 * chat Muse sesudah login (halaman login tidak punya kolom
 * itu); kunci relay = sidikJariCalib yang sama seperti
 * sebelumnya. Uji diri tetap berjalan untuk tugas lamanya
 * (tangkap sidik jari otomatis) — hanya tidak lagi menjadi
 * penentu warna titik. (Uji diri sendiri tetap memakai
 * RANTAI YANG SAMA (1.0.10) dengan ronde — Relay.snapshotRows
 * — untuk tugas tangkap sidik jarinya.)
 *
 * Arti warna final:
 * - HIJAU  = webview hidup + sudah login (halaman chat) +
 *   chat relay terkunci (sidik jari ada) — online & siap.
 * - KUNING = webview hidup + sudah login, relay BELUM
 *   terkunci (sidik jari belum ada).
 * - MERAH  = halaman login / belum login (kolom ketik
 *   kalibrasi tidak ditemukan di halaman yang termuat).
 * - ABU    = webview belum pernah selesai dimuat sesi ini.
 * Akun belum dikalibrasi tetap tanpa titik (perilaku lama).
 */
/*mp-titik-helpers-start*/
function titikStatusDariSinyal(s) {
  if (!s || !s.muat) return 'mati';
  if (!s.login) return 'bad';
  return s.terkunci ? 'ok' : 'warn';
}
/*mp-titik-helpers-end*/

async function segarkanStatusHidup(m) {
  if (!m || !isCalibrated(m.id)) return;
  const wv = webviews[m.id];
  if (!wv || typeof Relay === 'undefined' || !Relay || typeof Relay.waitForInput !== 'function') return;
  let login = false;
  try { login = !!(await Relay.waitForInput(wv, calibOf(m.id), { timeout: 4000, interval: 500 })); } catch (e) { login = false; }
  const prev = liveStatus[m.id];
  liveStatus[m.id] = { muat: true, login };
  if (!prev || prev.login !== login) renderSidebar();
}

function akunDotHtml(m) {
  if (!isCalibrated(m.id)) return '';
  const ls = liveStatus[m.id];
  const st = titikStatusDariSinyal({
    muat: !!(ls && ls.muat),
    login: !!(ls && ls.login),
    terkunci: !!sidikJariCalib(calibOf(m.id)),
  });
  const cls = st === 'ok' ? 'ok' : st === 'warn' ? 'warn' : st === 'bad' ? 'bad' : '';
  const title = st === 'ok' ? 'Online: halaman chat Muse terbuka, sudah login, chat relay terkunci — siap'
    : st === 'warn' ? 'Online + sudah login, tapi chat relay belum terkunci (sidik jari belum ada) — buka chat relay-nya di ruang akun ini atau tekan "Kunci chat yang sedang terbuka ini"'
    : st === 'bad' ? 'Belum login: halaman yang termuat adalah halaman login / kolom ketik chat tidak ditemukan — buka ruang akunnya dan login'
    : 'Belum termuat: jendela akun ini belum selesai dimuat sesi ini';
  return '<span class="akun-dot ' + cls + '" title="' + esc(title) + '"></span>';
}

async function cekDiriAnggota(m) {
  if (!m || !isCalibrated(m.id) || readStatus[m.id] === 'cek') return;
  readStatus[m.id] = 'cek';
  renderSidebar();
  try {
    const wv = ensureWebview(m);
    const calib = calibOf(m.id);
    // Tanpa reload (beda dengan warmUp ronde): uji diri tidak boleh
    // mengganggu halaman yang mungkin sedang dipakai login — cukup
    // tunggu kolom ketik muncul, lalu buktikan snapshot terbaca.
    await Relay.waitReady(wv);
    const siap = await Relay.waitForInput(wv, calib, { timeout: 20000 });
    let hasil = 'gagal';
    if (siap) {
      const snap = await Relay.snapshotRows(wv, calib);
      if (snap && Array.isArray(snap.rows)) {
        if (snap.rows.length >= 2) hasil = 'ok';
        else if (snap.rows.length === 1) hasil = 'satu';
      }
      // TANGKAP SIDIK JARI OTOMATIS (1.0.15): uji diri baru
      // saja membuktikan sebuah percakapan terbuka di webview
      // ini (daftar pesan >= 2 baris) — bila akun ini belum
      // punya sidik jari, tangkap sekarang dari DOM hidup,
      // tanpa menunggu tombol kunci dan tanpa aksi pemilik.
      // Inilah jalur penurunan yang nyata untuk kalibrasi
      // warisan: file datanya hanya menyimpan selector (teks
      // jangkar tidak pernah tersimpan di versi mana pun),
      // jadi sidik jari hanya bisa lahir dari halaman yang
      // sedang terbuka seperti ini.
      if (hasil === 'ok' && !sidikJariCalib(calib)) {
        try {
          const fpAuto = await Relay.captureFingerprint(wv, calib);
          if (fpAuto) {
            calib.fingerprint = fpAuto;
            calib.anchorText = fpAuto.anchorText;
            delete calib.url;
            save();
            updateAkunStatus();
          }
        } catch (e) { /* best-effort: uji diri tidak boleh gagal karena tangkap otomatis */ }
      }
    }
    readStatus[m.id] = hasil;
  } catch (e) {
    readStatus[m.id] = 'gagal';
  }
  renderSidebar();
}

/* ================= Kalibrasi ================= */
const CAL_STEPS = [
  { key: 'input', label: 'Langkah 1 dari 3: klik KOLOM KETIK chat di halaman Muse di bawah ini (tempat biasa mengetik pesan).' },
  { key: 'send', label: 'Langkah 2 dari 3: klik TOMBOL KIRIM di halaman Muse (tombol untuk mengirim pesan).' },
  { key: 'reply', label: 'Langkah 3 dari 3: klik salah satu BALON BALASAN Muse (pesan jawaban dari Muse, bukan pesanmu).' }
];

async function startCalibration() {
  const m = memberById(currentMemberId);
  if (!m) return;
  const wv = ensureWebview(m);
  await Relay.waitReady(wv);
  const banner = $('#cal-banner');
  const hasil = {};
  for (const step of CAL_STEPS) {
    banner.innerHTML = '<b>Kalibrasi ' + esc(m.name) + '</b> — ' + esc(step.label) +
      ' <button class="btn ghost small" id="cal-cancel">Batal</button>';
    banner.classList.remove('hidden');
    let cancelled = false;
    $('#cal-cancel').addEventListener('click', () => { cancelled = true; banner.classList.add('hidden'); });
    const selector = await Relay.calibrateClick(wv);
    if (cancelled) return;
    if (!selector) {
      banner.textContent = 'Kalibrasi gagal membaca elemen itu. Coba lagi.';
      return;
    }
    hasil[step.key] = selector;
  }
  // SIDIK JARI saat kalibrasi (1.0.14): kalibrasi selesai di
  // dalam percakapan -> sidik jari percakapan itu ditangkap dan
  // disimpan bersama selector (Relay.captureFingerprint
  // memeriksa struktural: kolom ketik terlihat + daftar pesan
  // >= 2 baris). Kalibrasi yang selesai saat halaman masih
  // layar awal TIDAK menyimpan sidik jari — persis jebakan
  // kunci-dari-layar-awal 1.0.12/1.0.13, kini dalam bentuk
  // sidik jari — dan banner menyatakannya terus terang beserta
  // langkah obatnya. (Penyimpanan URL kalibrasi 1.0.11–1.0.13
  // dibuang: URL situs Muse tidak berubah antar percakapan.)
  let sidikJariGagal = false;
  try {
    const fp = await Relay.captureFingerprint(wv, hasil);
    if (fp) { hasil.fingerprint = fp; hasil.anchorText = fp.anchorText; }
    else sidikJariGagal = true;
  } catch (e) { sidikJariGagal = true; }
  hasil.at = Date.now();
  state.calibrations[String(m.id)] = hasil;
  save();
  banner.innerHTML = '<b>Kalibrasi selesai.</b> Relay untuk ' + esc(m.name) + ' sudah dikonfigurasi. Tombol Kirim di grup akan aktif bila semua anggota grup sudah dikalibrasi.' +
    (sidikJariGagal
      ? '<br><b>Catatan:</b> halaman saat kalibrasi selesai tidak terbaca sebagai percakapan terbuka (daftar pesan berisi teks kalibrasi tidak ditemukan — kemungkinan masih layar awal), jadi sidik jari TIDAK disimpan. Buka dulu chat relay-nya (klik percakapannya sampai isi chatnya terlihat), lalu tekan tombol "Kunci chat yang sedang terbuka ini" untuk menangkap sidik jari chat-nya.'
      : '<br>Sidik jari percakapan ini sudah ditangkap dan disimpan — relay memeriksanya di daftar pesan pada setiap ronde.');
  updateAkunStatus();
  delete readStatus[m.id];
  cekDiriAnggota(m); // kalibrasi baru -> uji diri ulang (1.0.8)
  renderHome();
  renderGroupComposerState();
}

/*
 * KUNCI CHAT YANG SEDANG TERBUKA (1.0.12; makna diganti 1.0.14)
 * — jalan pintas mengunci percakapan tanpa ritual kalibrasi
 * penuh: pemilik membuka percakapan relay-nya sekali, menekan
 * tombol ini, dan aplikasi menangkap SIDIK JARI percakapan yang
 * sedang tampil (Relay.captureFingerprint) ke bidang kalibrasi
 * yang sama yang ditulis kalibrasi penuh. Selector kalibrasi
 * yang sudah ada tidak disentuh. Di 1.0.12/1.0.13 tombol ini
 * menangkap URL — terbukti mati oleh screenshot 23:43 (chat
 * terbuka penuh, URL tetap akar situs), jadi yang ditangkap
 * kini ISI percakapannya, bukan alamatnya.
 * PENOLAKAN (gaya 1.0.13): halaman yang terbuka bukan
 * percakapan yang terbaca (layar awal / daftar pesan tidak
 * ditemukan) -> sidik jari TIDAK disimpan, dan banner di ruang
 * akun ini menyatakan masalahnya + langkah pemulihannya.
 */
async function kunciChatSekarang() {
  const m = memberById(currentMemberId);
  if (!m) return;
  const wv = ensureWebview(m);
  const banner = $('#cal-banner');
  if (!isCalibrated(m.id)) {
    banner.innerHTML = '<b>Chat belum dikunci.</b> Akun ' + esc(m.name) + ' belum dikalibrasi — sidik jari butuh titik kalibrasi (kolom ketik + balon balasan) untuk membaca daftar pesan. <b>Langkahnya:</b> masuk dulu ke chat relay-nya sampai isi percakapannya terlihat, lalu jalankan "Kalibrasi relay" di dalam chat itu — sidik jari ikut tertangkap saat kalibrasi selesai.';
    banner.classList.remove('hidden');
    return;
  }
  const fp = await Relay.captureFingerprint(wv, calibOf(m.id));
  if (!fp) {
    banner.innerHTML = '<b>Chat belum dikunci.</b> Halaman yang sedang terbuka untuk ' + esc(m.name) + ' tidak terbaca sebagai percakapan (kolom ketik kalibrasi / daftar pesan berisi teks kalibrasi tidak ditemukan — kemungkinan masih layar awal situs Muse), jadi sidik jari tidak disimpan. <b>Langkahnya:</b> buka dulu chat relay-nya — klik percakapannya di daftar obrolan sampai isi chat dan kolom ketiknya terlihat — lalu tekan tombol "Kunci chat yang sedang terbuka ini" lagi.';
    banner.classList.remove('hidden');
    return;
  }
  const c = calibOf(m.id) || {};
  c.fingerprint = fp;
  c.anchorText = fp.anchorText;
  delete c.url; // bidang URL warisan 1.0.11–1.0.13: tidak dipakai lagi (1.0.14)
  state.calibrations[String(m.id)] = c;
  save();
  banner.innerHTML = '<b>Chat terkunci (sidik jari).</b> Sidik jari percakapan ' + esc(m.name) + ' sudah disimpan (jangkar: "' + esc(fp.anchorText.replace(/\s+/g, ' ').slice(0, 60)) + '") — mulai sekarang relay memeriksa sidik jari ini di daftar pesan pada setiap ronde.';
  banner.classList.remove('hidden');
  updateAkunStatus();
  renderSidebar();
  renderHome();
}

/* ================= Ruang grup ================= */
function openGroup(id) {
  currentGroupId = id;
  const g = groupById(id);
  if (!g) return;
  $('#grup-name').textContent = g.name;
  $('#grup-meta').textContent = g.memberIds.length + ' anggota';
  $('#grup-topic').innerHTML = '<b>Topik:</b> ' + esc(g.topic || '—');
  const stack = $('#grup-avatars');
  stack.innerHTML = '';
  g.memberIds.map(memberById).filter(Boolean).forEach((m) => {
    const a = document.createElement('span');
    a.className = 'avatar';
    setAvatarEl(a, m);
    a.title = m.name + ' — ' + m.role;
    stack.appendChild(a);
  });
  renderGroupFeed();
  renderGroupComposerState();
  renderNotifToggle();
  renderRouterToggle();
  renderHubToggle();
  showView('grup');
  // MODE HUB (1.0.25): grup dibuka -> riwayat hub dimuat penuh
  // (sinkron pertama memakai since=0), sesudahnya polling
  // ±5 detik yang menjaga feed tetap segar selama grup terbuka.
  if (hubModeAktif(g) && hubSiap()) {
    hubSinkronGrup(g).catch((e) => {
      hubFeedGrup(g.id).galat = e.message;
      if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
    });
  }
}

function renderGroupFeed() {
  // MODE HUB (1.0.25): feed grup ini membaca hub, bukan riwayat
  // relay lokal — renderHubFeed mengambil alih sepenuhnya.
  // Grup tanpa Mode Hub tidak pernah masuk cabang ini.
  const gFeed = currentGroupId != null ? groupById(currentGroupId) : null;
  if (gFeed && hubModeAktif(gFeed)) { renderHubFeed(gFeed); return; }
  // Pil pesan baru Mode Hub (1.0.26) tidak hidup di mode
  // relay: sembunyikan + lupakan render hub terakhir.
  hubSembunyikanPilBaru();
  hubFeedTerenderId = null;
  const feed = $('#grup-feed');
  feed.innerHTML = '';
  const msgs = state.messages.filter((x) => x.groupId === currentGroupId).sort((a, b) => a.id - b.id);
  msgs.forEach((msg) => {
    const card = document.createElement('div');
    card.className = 'msg-card';
    if (msg.senderType === 'system') {
      // Catatan menetap di feed (mis. anggota belum menjawab sampai batas
      // waktu) — tidak hilang tertimpa status berikutnya seperti teks
      // status sesaat di atas composer.
      card.classList.add('system');
      card.innerHTML = '<div>' + esc(msg.body) + '</div>';
    } else if (msg.senderType === 'owner') {
      card.classList.add('owner');
      let media = '';
      if (msg.attachment && msg.attachment.dataUrl) {
        if (String(msg.attachment.mime || '').indexOf('video/') === 0) {
          media = '<video class="msg-media" controls preload="metadata" src="' + msg.attachment.dataUrl + '"></video>';
        } else {
          media = '<img class="msg-media" alt="' + esc(msg.attachment.name || 'lampiran') + '" src="' + msg.attachment.dataUrl + '">';
        }
      }
      card.innerHTML =
        '<div class="msg-head"><span class="msg-time">' + fmtTime(msg.ts) + '</span>' +
        '<span class="msg-name">' + esc(state.owner.name) + '</span>' +
        '<span class="avatar" style="' + avatarStyle(state.owner) + '">' + avatarInner(state.owner) + '</span></div>' +
        (msg.body ? '<div>' + esc(msg.body) + '</div>' : '') + media;
    } else {
      const m = memberById(msg.memberId);
      const color = m ? m.color : '#555';
      card.style.background = color + '2b';
      card.style.borderColor = color + '77';
      card.innerHTML =
        '<div class="msg-head"><span class="avatar" style="' + avatarStyle(m) + '">' + avatarInner(m) + '</span>' +
        '<span class="msg-name">' + esc(m ? m.name : 'Anggota') + '</span>' +
        '<span class="msg-time">' + fmtTime(msg.ts) + '</span>' +
        (msg.verified ? '<span class="msg-verified">· balasan terverifikasi</span>' : '') +
        (msg.discussion ? '<span class="msg-verified">· tanggapan diskusi</span>' : '') +
        (msg.rantai ? '<span class="msg-verified">· balasan rantai</span>' : '') + '</div>' +
        '<div>' + esc(msg.body) + '</div>';
    }
    feed.appendChild(card);
    // MENU PESAN (1.0.30): klik kanan pada balon pemilik /
    // anggota membuka menu sebatas relay (Salin/Bagikan/
    // Balas-@); kartu sistem tidak bermenu.
    if (msg.senderType === 'owner' || msg.senderType === 'member') ikatMenuPesanRelay(card, msg);
  });
  // Kartu status hidup per anggota selama ronde relay berjalan: muncul
  // sebagai balon anggota itu ("sedang menjawab…") dan hilang berganti
  // balasannya begitu balasan terpanen. Murni tampilan — tidak disimpan.
  if (liveRound && liveRound.groupId === currentGroupId) {
    liveRound.order.forEach((mid) => {
      const text = liveRound.statuses[mid];
      if (!text) return;
      const m = memberById(mid);
      if (!m) return;
      const card = document.createElement('div');
      card.className = 'msg-card live';
      card.style.background = m.color + '1f';
      card.style.borderColor = m.color + '77';
      card.innerHTML =
        '<div class="msg-head"><span class="avatar" style="' + avatarStyle(m) + '">' + avatarInner(m) + '</span>' +
        '<span class="msg-name">' + esc(m.name) + '</span>' +
        '<span class="live-dot">●</span></div>' +
        '<div class="live-text">' + esc(text) + '</div>';
      feed.appendChild(card);
    });
  }
  feed.scrollTop = feed.scrollHeight;
  renderKutipanBar();
}

/*
 * Status hidup relay yang sedang berjalan (satu ronde pada satu grup):
 * { groupId, order: [memberId...], statuses: { memberId: teksStatus } }.
 * Diisi di awal ronde untuk semua anggota sasaran, diperbarui tiap tahap,
 * dan dibersihkan per anggota begitu balasannya masuk (balasan aslinya
 * menggantikan kartu status di feed).
 */
let liveRound = null;

function setLiveStatus(memberId, text) {
  if (!liveRound) return;
  if (text) liveRound.statuses[memberId] = text;
  else delete liveRound.statuses[memberId];
  if (currentView === 'grup' && currentGroupId === liveRound.groupId) renderGroupFeed();
}

function renderGroupComposerState() {
  if (currentGroupId == null) return;
  const g = groupById(currentGroupId);
  if (!g) return;
  // MODE HUB (1.0.25): composer grup ini TIDAK tunduk pada
  // kalibrasi/relayBusy — kirim adalah POST ke hub yang tidak
  // pernah menunggu jawaban. Tombol hanya nonaktif bila
  // alamat hub / token Pian belum diisi di Pengaturan.
  if (hubModeAktif(g)) {
    const btnH = $('#btn-kirim');
    const hintH = $('#composer-hint');
    if (!hubSiap()) {
      btnH.disabled = true;
      hintH.textContent = 'Mode Hub menyala di grup ini, tapi alamat hub / token Pian belum diisi. Buka "Pengaturan" di sidebar kiri bawah dan isi token Pian sekali — sesudah itu grup ini membaca + menulis ke hub.';
    } else {
      btnH.disabled = false;
      hintH.textContent = 'Mode Hub: pesanmu terkirim langsung ke hub sebagai Pian dan TIDAK menunggu jawaban — kamu bisa langsung mengetik pesan berikutnya. Balasan anggota muncul sendiri di feed ini (sinkron tiap ±5 detik). Relay tidak jalan di grup ini.';
    }
    return;
  }
  const belum = g.memberIds.map(memberById).filter((m) => m && !isCalibrated(m.id));
  const btn = $('#btn-kirim');
  const hint = $('#composer-hint');
  if (belum.length) {
    btn.disabled = true;
    hint.textContent = 'Relay belum siap: ' + belum.map((m) => m.name).join(', ') + ' belum dikalibrasi. Buka ruang akunnya, login, lalu klik "Kalibrasi relay". Tidak ada pesan yang dikirim sebelum semua siap.';
  } else {
    btn.disabled = relayBusy;
    hint.textContent = 'Ketik + Enter: aplikasi mengantar sendiri ke sesi Muse tiap anggota dan memanen semua balasannya ke sini — kamu cukup menunggu di grup ini. Tanpa @ = semua anggota ditanya; @Nama = hanya anggota itu.' +
      (routerAktif(g) ? ' Router grup ini NYALA: pesanmu diantar berlabel pengirim dan balasan anggota yang men-@ anggota lain diteruskan berantai (maks 6 lompatan); ronde diskusi otomatis mati selama router menyala.' : '');
  }
}

function setRelayStatus(text) {
  $('#relay-status').textContent = text || '';
}

/*
 * SUARA NOTIFIKASI (1.0.5, syarat pemilik 20:06 + klarifikasi 20:07).
 *
 * Bunyi lembut bawaan aplikasi (disintesis WebAudio — dua nada sine
 * pelan, tanpa file audio) berbunyi saat:
 * (a) balasan anggota terpanen masuk ke feed grup — ronde utama DAN
 *     tanggapan diskusi (panggilan bunyiNotif() di kedua tempat itu);
 * (b) balasan Muse BARU muncul di RUANG PERSONAL seorang anggota —
 *     dideteksi pengawas pollRuangPersonal di bawah, termasuk saat
 *     pemilik sedang tidak membuka ruang itu, selama aplikasi jalan.
 * Satu bunyi per balasan masuk, dengan COOLDOWN 1,5 detik: beberapa
 * balasan yang masuk nyaris bersamaan cukup menghasilkan satu bunyi,
 * bukan rentetan.
 *
 * Saklarnya tombol "🔔 Suara" di header grup; keadaan awal NYALA dan
 * tersimpan di file data yang sama (state.settings.notifSound —
 * tidak adanya nilai berarti nyala; hanya false yang mematikan).
 *
 * KEJUJURAN PENGAWAS PERSONAL (b): deteksinya best-effort, BUKAN
 * jaminan. Ia hanya bisa mengawasi webview yang SUDAH ADA (pernah
 * dibuat karena ruang akunnya dibuka atau ronde grup berjalan) dan
 * sudah terkalibrasi; polling tiap 4 detik + balasan harus stabil
 * pada 2 pembacaan berturut-turut supaya tidak berbunyi untuk
 * balasan yang masih mengalir, jadi bunyi bisa terlambat ±8–12
 * detik dari balasan tampil. Balasan voice note tidak memicu bunyi
 * pengawas (tidak ada teks yang lolos validasi panen). Selama ronde
 * grup berjalan pengawas berhenti (pemanen grup yang berkuasa) dan
 * baseline-nya disinkronkan dari panen grup supaya tidak dobel.
 */
let notifAudioCtx = null;
let notifBunyiTerakhir = 0;
const NOTIF_COOLDOWN_MS = 1500;

function notifAktif() {
  return !state || !state.settings || state.settings.notifSound !== false;
}

function bunyiNotif() {
  if (!notifAktif()) return;
  const now = Date.now();
  if (now - notifBunyiTerakhir < NOTIF_COOLDOWN_MS) return;
  notifBunyiTerakhir = now;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!notifAudioCtx) notifAudioCtx = new AC();
    const ctx = notifAudioCtx;
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime;
    // Dua nada lembut berurutan (E6 -> A6), gain rendah, decay halus.
    [[1318.5, 0], [1760, 0.09]].forEach((pasangan) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = pasangan[0];
      gain.gain.setValueAtTime(0.0001, t0 + pasangan[1]);
      gain.gain.exponentialRampToValueAtTime(0.08, t0 + pasangan[1] + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + pasangan[1] + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + pasangan[1]);
      osc.stop(t0 + pasangan[1] + 0.4);
    });
  } catch (e) { /* audio tidak tersedia: diam saja, jangan ganggu relay */ }
}

function renderNotifToggle() {
  const btn = $('#btn-notif');
  if (!btn) return;
  btn.textContent = notifAktif() ? '🔔 Suara: Nyala' : '🔕 Suara: Mati';
}

/* Baseline + kandidat pengawas ruang personal (lihat catatan di atas). */
const personalSeen = {};  // memberId -> teks balasan terakhir yang sudah diketahui
const personalCalon = {}; // memberId -> { text, count } kandidat balasan baru menunggu stabil

async function pollRuangPersonal() {
  if (!state || !state.members || relayBusy) return;
  for (const m of state.members) {
    const wv = webviews[m.id];
    if (!wv) continue; // webview belum pernah dibuat sesi ini: tidak bisa diawasi
    const calib = calibOf(m.id);
    if (!calib) continue;
    let text = '';
    try { text = await Relay.readLastReply(wv, calib); } catch (e) { text = ''; }
    if (!text || !Relay.isPlausibleReply(text)) continue;
    if (personalSeen[m.id] === undefined) {
      personalSeen[m.id] = text; // baseline awal: riwayat lama tidak dibunyikan
      continue;
    }
    if (text === personalSeen[m.id]) { delete personalCalon[m.id]; continue; }
    const calon = personalCalon[m.id];
    if (calon && calon.text === text) {
      calon.count += 1;
      if (calon.count >= 2) {
        personalSeen[m.id] = text;
        delete personalCalon[m.id];
        bunyiNotif();
      }
    } else {
      personalCalon[m.id] = { text, count: 1 };
    }
  }
}

/*
 * Lampiran pesan grup (1.0.3): foto PNG/JPG/WebP atau video MP4, maks.
 * 15 MB. File disimpan LOKAL sebagai data URL menempel pada pesan pemilik
 * di file data aplikasi, dan tampil beneran di feed grup (gambar terlihat,
 * video bisa diputar).
 *
 * KEJUJURAN RELAY: melampirkan file beneran ke UI web Muse TIDAK
 * diotomatiskan di build ini — elemen unggah situs Muse tidak termasuk
 * kalibrasi (yang terkalibrasi hanya kolom ketik, tombol kirim, balon
 * balasan) dan selector-nya tidak dikenal, jadi memaksakan otomasi unggah
 * berisiko merusak alur kirim tanpa bisa diuji di Mac. Fallback yang
 * diterapkan: relay menyampaikan ke tiap anggota KETERANGAN lampirannya
 * (jenis + nama file) di dalam teks pesan, ditulis apa adanya bahwa dari
 * sesi chat itu anggota hanya menerima keterangannya, bukan file aslinya.
 */
let stagedAttachment = null; // { name, mime, dataUrl } | null
const LAMPIRAN_MAKS = 15 * 1024 * 1024;

function renderLampiranChip() {
  const chip = $('#lampiran-chip');
  if (!stagedAttachment) {
    chip.classList.add('hidden');
    return;
  }
  const jenis = stagedAttachment.mime.indexOf('video/') === 0
    ? '🎬 Video'
    : stagedAttachment.mime.indexOf('image/') === 0 ? '🖼 Foto' : '📎 File';
  $('#lampiran-nama').textContent = jenis + ': ' + stagedAttachment.name;
  chip.classList.remove('hidden');
}

function prosesLampiran(file, done) {
  if (!file) return;
  const isVideo = file.type.indexOf('video/') === 0;
  const isImage = file.type.indexOf('image/') === 0;
  if (!isVideo && !isImage) {
    setRelayStatus('Lampiran ditolak: hanya foto (PNG/JPG/WebP) atau video (MP4).');
    return;
  }
  if (file.size > LAMPIRAN_MAKS) {
    setRelayStatus('Lampiran ditolak: ukuran ' + (file.size / 1048576).toFixed(1) + ' MB melebihi batas 15 MB.');
    return;
  }
  if (isVideo) {
    const reader = new FileReader();
    reader.onload = () => done({ name: file.name, mime: file.type, dataUrl: reader.result });
    reader.readAsDataURL(file);
    return;
  }
  // Foto: perkecil sisi terpanjang ke maks. 1600 piksel (JPEG 0,88) supaya
  // file data aplikasi tidak membengkak; tetap tajam untuk feed + cetak kecil.
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const max = 1600;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      if (scale >= 1 && file.size <= 3 * 1024 * 1024) {
        done({ name: file.name, mime: file.type, dataUrl: reader.result });
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      done({ name: file.name, mime: 'image/jpeg', dataUrl: canvas.toDataURL('image/jpeg', 0.88) });
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

/*
 * Sasaran pesan grup:
 * - Ada @Nama yang cocok dengan nama anggota grup (nama lengkap atau nama
 *   depan, tidak peka huruf besar/kecil) -> HANYA anggota itu yang ditanya.
 * - Tidak ada mention yang cocok (termasuk "@" polos di awal kalimat)
 *   -> broadcast ke SEMUA anggota grup.
 */
function parseMentionTargets(text, members) {
  const lower = text.toLowerCase();
  const found = members.filter((m) => {
    const full = '@' + m.name.toLowerCase();
    if (lower.includes(full)) return true;
    const first = m.name.toLowerCase().split(/\s+/)[0];
    const re = new RegExp('@' + first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])', 'i');
    return re.test(text);
  });
  return found.length ? found : members;
}

/*
 * POPUP SARAN MENTION (1.0.5) — bukti lapangan: pemilik mengetik
 * "@Mika" di composer grup dan daftar saran anggota TIDAK tampil sama
 * sekali. Akarnya dari kode: fitur popup itu memang BELUM PERNAH ADA —
 * yang ada hanya parseMentionTargets di atas (bekerja diam-diam saat
 * pesan terkirim) dan tulisan "(@ untuk mention)" di placeholder.
 * Tidak ada elemen daftar saran di HTML, tidak ada CSS-nya, dan tidak
 * ada pendengar 'input' di composer yang memunculkannya.
 *
 * Kini: mengetik "@" di composer memunculkan daftar anggota grup yang
 * sedang dibuka, tersaring mengikuti huruf sesudah "@". Klik item —
 * atau Enter/Tab saat popup terbuka — memilih anggota itu dan mention
 * "@Nama " tertulis terformat di posisi kursor. Panah atas/bawah
 * berpindah pilihan, Esc menutup. Pilihan mention lewat Enter TIDAK
 * mengirim pesan: pendengar keydown mention didaftarkan SEBELUM
 * pendengar Enter=kirim dan menghentikannya (stopImmediatePropagation)
 * selama popup terbuka.
 */
/*mp-mention-helpers-start*/
function mentionQueryAt(text, caret) {
  if (typeof text !== 'string' || typeof caret !== 'number' || caret < 0 || caret > text.length) return null;
  const upto = text.slice(0, caret);
  const at = upto.lastIndexOf('@');
  if (at < 0) return null;
  const query = upto.slice(at + 1);
  // Token mention aktif hanya berisi huruf/angka/titik/strip/garis bawah;
  // ada spasi atau tanda lain berarti "@" itu sudah bukan sedang diketik.
  if (!/^[A-Za-z0-9._-]*$/.test(query)) return null;
  // "@" harus di awal teks atau sesudah spasi — "@" yang menempel kata
  // (mis. alamat email) bukan mention.
  if (at > 0 && !/\s/.test(upto.charAt(at - 1))) return null;
  return { start: at, query };
}

function filterMentionMembers(members, query) {
  const q = String(query == null ? '' : query).toLowerCase();
  const cocok = (members || []).filter((m) => m && typeof m.name === 'string' && m.name.toLowerCase().includes(q));
  // Yang namanya DIAWALI query didahulukan (paling relevan); sisanya
  // mengikuti urutan grup.
  return cocok
    .filter((m) => m.name.toLowerCase().startsWith(q))
    .concat(cocok.filter((m) => !m.name.toLowerCase().startsWith(q)));
}
/*mp-mention-helpers-end*/

/*
 * HELPER MURNI ROUTER AGEN-KE-AGEN (1.0.24) — logika murni
 * router sesuai DESAIN-ROUTER-AGEN.md: label pengirim, pindai
 * @ pada balasan terpanen, dan mesin keadaan rantai + pengaman
 * (batas lompatan 6, batas antar total 12, batas umur 15
 * menit, deteksi pengulangan >= 90%, deteksi ping-pong 2
 * siklus, pembatalan). Blok ini TANPA DOM/state aplikasi
 * supaya bisa diuji headless (test/router.test.js mengekstrak
 * blok berpenanda ini persis seperti helper mention); bagian
 * yang menyentuh webview/feed hidup di mesin rantai di bawah
 * (jalankanRantaiRouter) dan hanya memakai helper di sini.
 */
/*mp-router-helpers-start*/
const ROUTER_HOP_MAKS = 6;
const ROUTER_ANTAR_MAKS = 12;
const ROUTER_UMUR_MAKS_MS = 15 * 60 * 1000;
const ROUTER_MIRIP_MAKS = 0.9;

function routerLabelPesan(namaGrup, namaPengirim, isi) {
  // Bentuk persis desain 1.3: "[<nama grup> — dari <pengirim>]"
  // (untuk grup bernama "Grup Produksi": "[Grup Produksi — dari
  // Luna Maya]").
  return '[' + namaGrup + ' — dari ' + namaPengirim + ']\n' + isi;
}

function routerEkorRantai(judul, hop) {
  return '— Rantai "' + judul + '" · lompatan ' + hop + ' dari ' + ROUTER_HOP_MAKS +
    '. Balas dengan @Nama bila mau diteruskan ke anggota itu; tanpa @ bila selesai.';
}

/*
 * Pindai @ pada balasan terpanen: aturan cocok yang sama dengan
 * parseMentionTargets (nama lengkap, atau nama depan dengan
 * batas kata), TAPI hasilnya daftar yang benar-benar disebut
 * (bisa kosong — parseMentionTargets mengembalikan semua
 * anggota bila tidak ada yang cocok, yang salah untuk routing).
 * @ pada diri sendiri diabaikan; nama di luar grup tidak cocok
 * apa pun; @Pian/@Bos bukan anggota grup jadi tidak pernah
 * ter-route (pesan lantai terbuka, bola di tangan Bos).
 */
function routerScanMentions(teks, members, selfId) {
  const asli = String(teks || '');
  const lower = asli.toLowerCase();
  return (members || []).filter((m) => {
    if (!m || m.id === selfId) return false;
    if (lower.includes('@' + m.name.toLowerCase())) return true;
    const first = m.name.toLowerCase().split(/\s+/)[0];
    const re = new RegExp('@' + first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])', 'i');
    return re.test(asli);
  });
}

function routerNormalisasi(teks) {
  return String(teks || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/* Kemiripan dua teks ternormalisasi: 1 - jarak Levenshtein /
 * panjang terpanjang. 1 = identik, 0 = tidak berkaitan. */
function routerKemiripan(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  if (s === t) return 1;
  if (!s.length || !t.length) return 0;
  let prev = [];
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[t.length] / Math.max(s.length, t.length);
}

function routerBuatRantai(judul, now) {
  return {
    judul: judul || 'diskusi grup',
    lahirPada: now,
    hop: 0,               // kedalaman lompatan terdalam yang sudah dieksekusi
    antarTotal: 0,        // seluruh antar (fan-out dihitung per target)
    jejak: [],            // { memberId, norm } — 3 pesan rantai terakhir
    tepi: [],             // { dari, ke } — urutan antar untuk deteksi ping-pong
    sudahDiroute: {},     // kunci memberId|hash teks -> true (idempoten)
    antarTerakhirPada: 0,
    antarKeAkun: {},      // memberId -> cap waktu antar terakhir (jeda per akun)
    batal: false,
    sebabBatal: ''
  };
}

function routerHashTeks(teks) {
  const s = String(teks || '');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function routerSudahDiroute(chain, memberId, teks) {
  return !!chain.sudahDiroute[memberId + '|' + routerHashTeks(routerNormalisasi(teks))];
}

function routerTandaiDiroute(chain, memberId, teks) {
  chain.sudahDiroute[memberId + '|' + routerHashTeks(routerNormalisasi(teks))] = true;
}

/*
 * Catat satu pesan ke jejak rantai; kembalikan true bila teks
 * ini pengulangan (kemiripan >= 90% dengan SALAH SATU dari 3
 * pesan rantai terakhir) — pesan pengulangan tidak dirouting
 * dan rantai ditutup (pengaman desain 6).
 */
function routerNilaiBalasan(chain, memberId, teks) {
  const norm = routerNormalisasi(teks);
  const ulangan = norm.length > 0 && chain.jejak.some((j) => routerKemiripan(j.norm, norm) >= ROUTER_MIRIP_MAKS);
  chain.jejak.push({ memberId, norm });
  if (chain.jejak.length > 3) chain.jejak = chain.jejak.slice(-3);
  return ulangan;
}

/*
 * Rencana satu kejadian antar: satu balasan (pada kedalaman
 * tertentu) mau diteruskan ke sejumlah target. Menolak dengan
 * sebab persis bila rantai sudah dibatalkan / lewat umur /
 * lompatannya melewati batas / kuota antar total habis; bila
 * kuota tinggal sebagian, fan-out dipotong ke kuota itu dan
 * pemanggil menutup rantai sesudahnya (sebab 'antar-total').
 */
function routerRencanaAntar(chain, kedalaman, jumlahTarget, now) {
  if (chain.batal) return { boleh: false, sebab: 'dibatalkan', kuota: 0 };
  if (now - chain.lahirPada > ROUTER_UMUR_MAKS_MS) return { boleh: false, sebab: 'umur', kuota: 0 };
  if (kedalaman > ROUTER_HOP_MAKS) return { boleh: false, sebab: 'lompatan', kuota: 0 };
  const sisa = ROUTER_ANTAR_MAKS - chain.antarTotal;
  if (sisa <= 0) return { boleh: false, sebab: 'antar-total', kuota: 0 };
  return { boleh: true, sebab: null, kuota: Math.min(sisa, jumlahTarget) };
}

/*
 * Catat satu antar nyata (satu target): penghitung antar total
 * naik, tepi direkam, cap jeda diperbarui. Kembalikan true bila
 * 4 tepi terakhir membentuk ping-pong 2 siklus penuh antara
 * pasangan yang sama (A->B, B->A, A->B, B->A) — pengaman
 * desain 7: sopan-sopan-an bolak-balik adalah pengulangan
 * berbaju lain, rantai ditutup walau teksnya berganti-ganti.
 */
function routerCatatAntar(chain, dariId, keId, now) {
  chain.antarTotal += 1;
  chain.tepi.push({ dari: dariId, ke: keId });
  chain.antarTerakhirPada = now;
  chain.antarKeAkun[keId] = now;
  const t = chain.tepi;
  if (t.length >= 4) {
    const a = t[t.length - 4], b = t[t.length - 3], c = t[t.length - 2], d = t[t.length - 1];
    if (a.dari !== a.ke && a.dari === c.dari && a.ke === c.ke && b.dari === d.dari && b.ke === d.ke && a.dari === b.ke && a.ke === b.dari) return true;
  }
  return false;
}

function routerBatalkan(chain, sebab) {
  chain.batal = true;
  chain.sebabBatal = sebab || 'manual';
}

/* Catatan penutup rantai di feed — setiap rantai yang berhenti
 * meninggalkan sebabnya dengan bahasa polos (desain 2). */
function routerCatatanTutup(sebab, chain) {
  switch (sebab) {
    case 'selesai': return '🔀 Rantai selesai — tidak ada @ baru. (' + chain.antarTotal + ' antar, ' + chain.hop + ' lompatan)';
    case 'lompatan': return '🔀 Rantai berhenti — batas ' + ROUTER_HOP_MAKS + ' lompatan tercapai. Lanjutkan manual bila perlu.';
    case 'antar-total': return '🔀 Rantai berhenti — batas ' + ROUTER_ANTAR_MAKS + ' antar total tercapai. Lanjutkan manual bila perlu.';
    case 'umur': return '🔀 Rantai berhenti — batas umur rantai 15 menit tercapai.';
    case 'pengulangan': return '🔀 Rantai berhenti — pengulangan terdeteksi (balasan nyaris sama dengan pesan rantai sebelumnya).';
    case 'ping-pong': return '🔀 Rantai berhenti — dua anggota saling lempar 2 putaran penuh (ping-pong) tanpa peserta atau @ baru.';
    case 'bos': return '🔀 Rantai dihentikan — pesan baru dari Bos membatalkan rantai.';
    case 'stop': return '🔀 Rantai dihentikan — tombol ⏹ Hentikan rantai.';
    default: return '🔀 Rantai berhenti (' + sebab + ').';
  }
}
/*mp-router-helpers-end*/

/*
 * HELPER MURNI MODE HUB (1.0.25) — logika murni jembatan ke
 * hub tim (server Cloudflare + Supabase yang sudah live):
 * pemetaan nama grup -> slug channel, pencocokan slug pengirim
 * hub -> anggota aplikasi (buat avatar/warna/nama tampil),
 * penggabungan hasil polling "since" (dedup per id, urut naik,
 * lastId = id terbesar), pembangunan jalur query pesan, dan
 * penyamaran token untuk tampilan pengaturan. Blok ini TANPA
 * DOM/state/jaringan supaya bisa diuji headless
 * (test/hub.test.js mengekstrak blok berpenanda ini persis
 * seperti helper mention/router); bagian yang menyentuh
 * fetch/feed hidup di mesin hub di bawah (hubSinkronGrup dst).
 */
/*mp-hub-helpers-start*/
const HUB_URL_BAWAAN = 'https://muse-productive-hub.travelscoot2234.workers.dev';
const HUB_POLL_MS = 5000;

/* Tiga grup yang sudah disediakan pemilik -> channel hub-nya
 * persis. Kunci = nama grup ternormalisasi (huruf kecil, spasi
 * dirapikan). Grup lain jatuh ke aturan slug umum di bawah. */
const HUB_CHANNEL_TETAP = {
  'grup produksi': 'grup-produksi',
  'produksi yt cerita pian': 'produksi-cerita-pian',
  'produksi yt katanya': 'produksi-katanya'
};

function hubSlugChannel(namaGrup) {
  const nama = String(namaGrup || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (HUB_CHANNEL_TETAP[nama]) return HUB_CHANNEL_TETAP[nama];
  const slug = nama
    .replace(/ /g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'grup';
}

/* Slug pengirim hub (nama depan huruf kecil: luna, ariel,
 * dian, mika, manohara) -> anggota aplikasi yang namanya cocok
 * (nama depan sama, atau nama lengkap terslug sama). null bila
 * tidak ada anggota yang cocok (pemanggil jatuh ke senderName
 * dari hub). */
function hubCariAnggota(slug, members) {
  const s = String(slug || '').toLowerCase();
  if (!s) return null;
  return (members || []).find((m) => {
    if (!m) return false;
    // Ikatan hub eksplisit (1.0.31): akun slot menyimpan slug
    // resmi terbitan server di m.hubSlug — identitasnya
    // TERPAKU ke slug itu saja. Pencocokan nama dilewati
    // untuknya: hub bisa punya anggota lain yang namanya
    // terslug sama persis (sufiks -2/-3), dan pesan anggota
    // lain itu tidak boleh nyangkut ke jendela akun ini.
    if (typeof m.hubSlug === 'string' && m.hubSlug) return m.hubSlug.toLowerCase() === s;
    if (typeof m.name !== 'string') return false;
    const depan = m.name.toLowerCase().split(/\s+/)[0];
    const penuh = m.name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    return depan === s || penuh === s;
  }) || null;
}

/* Nama tampil pengirim pesan hub: 'pian' = pemilik sendiri
 * (nama tampil Bos dari data aplikasi); anggota = nama tampil
 * akun aplikasi yang cocok; sisanya nama dari hub (senderName)
 * atau slug mentahnya. */
function hubNamaTampil(msg, members, ownerName) {
  const slug = msg && msg.sender;
  if (slug === 'pian') return ownerName || 'Pian';
  const m = hubCariAnggota(slug, members);
  if (m) return m.name;
  return (msg && msg.senderName) || slug || 'Anggota';
}

/*
 * Gabung hasil polling ke daftar yang sudah ada: dedup per id
 * server (id numerik > 0 — pesan optimistis lokal ber-id
 * negatif TIDAK pernah masuk sini; ia hidup terpisah di daftar
 * "sementara" feed), urut naik per id, dan lastId = id terbesar
 * yang kini diketahui (0 bila kosong) — lastId inilah "since"
 * polling berikutnya, jadi pesan yang sama tidak pernah
 * terambil dua kali dan tidak ada pesan yang meloncat.
 */
function hubGabungPesan(ada, masuk) {
  const perId = new Map();
  (ada || []).forEach((m) => { if (m && typeof m.id === 'number' && m.id > 0) perId.set(m.id, m); });
  (masuk || []).forEach((m) => { if (m && typeof m.id === 'number' && m.id > 0) perId.set(m.id, m); });
  const pesan = [...perId.values()].sort((a, b) => a.id - b.id);
  return { pesan, lastId: pesan.length ? pesan[pesan.length - 1].id : 0 };
}

function hubPathMessages(channel, since) {
  return '/messages?channel=' + encodeURIComponent(String(channel || '')) + '&since=' + (Number(since) || 0);
}

/*
 * Isi pesan ANTAR-BANGUN (1.0.25, amendemen pemilik): pesan
 * penunjuk singkat yang diantar ke chat terkunci (Relay Grup)
 * tiap anggota supaya ia bangun dan membaca hub. Polanya
 * PERSIS: label "[Hub — dari Pian]" + isi pesan pemilik, lalu
 * satu baris perintah membaca transkrip channel-nya dan
 * membalas DI HUB (bukan di chat relay itu). Pesan ini TIDAK
 * ditulis ke hub oleh aplikasi — ia hanya penunjuk; balasan
 * anggota ditulis anggota itu sendiri ke hub.
 */
function hubPesanBangun(isiPesan, slugChannel) {
  return hubPesanBel('Pian', isiPesan, slugChannel);
}

/*
 * Isi BEL OTOMATIS antar-anggota (1.0.26): pola yang sama
 * persis dengan antar-bangun, hanya label pengirimnya nama
 * tampil ANGGOTA yang menulis pesan hub itu (bukan Pian).
 * Satu formatter untuk dua-duanya (hubPesanBangun di atas
 * mendelegasikan ke sini) supaya polanya tidak pernah
 * bercabang dua.
 */
function hubPesanBel(namaPengirim, isiPesan, slugChannel) {
  return '[Hub — dari ' + String(namaPengirim || 'Anggota') + '] ' + String(isiPesan || '') +
    '\nBaca transkrip hub channel ' + slugChannel + ' buat konteks lengkapnya, lalu balas DI HUB (bukan di chat ini).';
}

/* Slug hub seorang anggota = kata pertama namanya, huruf
 * kecil, karakter di luar [a-z0-9-] dibuang ('Luna Maya' ->
 * 'luna', 'Manohara' -> 'manohara'). '' bila tak bernama. */
function hubSlugAnggota(m) {
  if (!m) return '';
  // Ikatan hub eksplisit (1.0.31): slug resmi terbitan server
  // yang tersimpan di akun slot menang atas slug tebakan nama.
  if (typeof m.hubSlug === 'string' && m.hubSlug) return m.hubSlug.toLowerCase();
  if (typeof m.name !== 'string') return '';
  return m.name.toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9-]/g, '');
}

/*
 * KONFIRMASI KOSONG (1.0.27, anti-loop konfirmasi) — murni.
 * Temuan lapangan 1.0.26: rantai bel berubah jadi loop
 * "Siap @luna" -> "Siap @ariel" -> "Siap @luna" tanpa henti,
 * karena tiap konfirmasi sopan ber-tag membel yang di-tag.
 * Perintah pemilik: "Cukup sekali aja balesnya", "jangan
 * berkali2" — kecuali tanya kerjaan baru, saling balas tetap
 * boleh. Maka pesan yang isinya HANYA konfirmasi kosong
 * TIDAK PERNAH membel/membangunkan: sesudah mention dibuang
 * (slug "@luna" maupun nama tampil "@Luna Maya"/"@Luna"
 * dari daftar anggota yang diberikan), emoji + tanda baca
 * dibuang, sisa teks harus 1–4 kata dan SEMUANYA kata
 * konfirmasi pendek di bawah ini. Angka di sisa teks = ada
 * materi -> bukan konfirmasi kosong. Kata apa pun di luar
 * daftar (pertanyaan, tugas, sumber, angka) -> bukan.
 */
const HUB_KONFIRMASI_KATA = [
  'siap', 'oke', 'ok', 'hadir', 'aman', 'masuk', 'diterima',
  'tes', 'beb', 'ya', 'iya', 'baik', 'beres', 'noted', 'mantap'
];

function hubKonfirmasiKosong(teks, members) {
  let t = String(teks || '').toLowerCase();
  if (!t.trim()) return false;
  (members || []).forEach((m) => {
    if (!m || typeof m.name !== 'string') return;
    const nama = m.name.toLowerCase();
    t = t.split('@' + nama).join(' ');
    t = t.split('@' + nama.split(/\s+/)[0]).join(' ');
  });
  t = t.replace(/@[a-z0-9][a-z0-9-]*/g, ' ');
  if (/[0-9]/.test(t)) return false; // angka = ada materi
  const kata = t.match(/[a-z]+/g) || [];
  if (!kata.length || kata.length > 4) return false;
  return kata.every((k) => HUB_KONFIRMASI_KATA.indexOf(k) >= 0);
}

/*
 * Mention @all / @semua (1.0.27) — murni: token mention
 * yang slug-nya PERSIS 'all' atau 'semua' (case-insensitive).
 * Token ditangkap utuh dulu, jadi "@allow" atau "@semuaa"
 * TIDAK kena — yang diuji slug lengkapnya, bukan awalan.
 */
function hubAdaMentionAll(teks) {
  const cocok = String(teks || '').match(/@([a-z0-9][a-z0-9-]*)/gi) || [];
  return cocok.some((t) => {
    const s = t.slice(1).toLowerCase();
    return s === 'all' || s === 'semua';
  });
}

/* Jeda antar-bel (1.0.26): angka yang sama dengan jeda antar
 * rantai yang sudah terbukti di aplikasi ini — global 1,5
 * detik antar antar apa pun, 4 detik sebelum akun yang sama
 * diantar lagi. */
const HUB_BEL_JEDA_GLOBAL_MS = 1500;
const HUB_BEL_JEDA_AKUN_MS = 4000;

/*
 * Deteksi BEL OTOMATIS (1.0.26) — murni: pesan hub -> daftar
 * anggota yang harus DIBEL (dibangunkan ke chat terkuncinya).
 * Aturannya keras:
 * - Pengirim harus ANGGOTA. Pesan 'pian' -> [] (pesan pemilik
 *   jalurnya antar-bangun 1.0.25, bukan bel).
 * - Id pesan yang sudah ada di sudahDibel -> [] (idempoten:
 *   satu pesan tidak pernah membel dua kali).
 * - Hanya mention EKSPLISIT '@slug' di badan pesan yang
 *   membel; tanpa mention -> []. Slug disebut dicocokkan ke
 *   anggota lewat hubCariAnggota (nama depan / nama lengkap
 *   terslug); slug tak dikenal diabaikan.
 * - KONFIRMASI KOSONG tidak pernah membel (1.0.27):
 *   hubKonfirmasiKosong -> [] — obat loop "Siap @luna"
 *   bolak-balik; pesan berisi tetap membel normal.
 * - '@all'/'@semua' (1.0.27) menimpa aturan mention biasa:
 *   SEMUA anggota dibel, kecuali pengirim sendiri dan
 *   manohara (tetap tidak pernah dibel, aturan di bawah).
 * - Sasaran yang TIDAK pernah dibel: pian (tidak punya chat
 *   relay), manohara (akun pemilik sendiri di aplikasi ini),
 *   dan pengirim itu sendiri.
 * - Maks 1 bel per anggota per pesan (disebut berkali-kali
 *   tetap satu).
 * Pengirim 'manohara' BOLEH membel anggota lain — justru itu
 * skenario lapangannya (tantangan Manohara di hub kini
 * membangunkan yang ditantang).
 * - BALASAN (1.0.30): parameter opsional pesanAsal — pesan
 *   yang membalas pesan anggota X mengebel X juga (union
 *   dengan sasaran mention), lewat hubTargetBelBalasan.
 *   Konfirmasi kosong tetap tidak membel, balasan atau
 *   bukan (gerbang di atas berjalan lebih dulu).
 */
function hubDeteksiBel(msg, members, sudahDibel, pesanAsal) {
  if (!msg || typeof msg.id !== 'number' || msg.id <= 0) return [];
  const pengirim = String(msg.sender || '').toLowerCase();
  if (!pengirim || pengirim === 'pian') return [];
  if (Array.isArray(sudahDibel) && sudahDibel.indexOf(msg.id) >= 0) return [];
  if (hubKonfirmasiKosong(msg.body, members)) return [];
  const anggotaPengirim = hubCariAnggota(pengirim, members);
  if (hubAdaMentionAll(msg.body)) {
    return (members || []).filter((m) => m && m !== anggotaPengirim && hubSlugAnggota(m) !== 'manohara');
  }
  const cocok = String(msg.body || '').match(/@([a-z0-9][a-z0-9-]*)/gi) || [];
  const hasil = [];
  const sudahTarget = new Set();
  cocok.forEach((t) => {
    const slug = t.slice(1).toLowerCase();
    if (slug === 'pian' || slug === 'manohara') return;
    const m = hubCariAnggota(slug, members);
    if (!m) return;
    if (anggotaPengirim && m === anggotaPengirim) return;
    if (hubSlugAnggota(m) === 'manohara') return;
    if (sudahTarget.has(m)) return;
    sudahTarget.add(m);
    hasil.push(m);
  });
  // Balasan ke pesan anggota X = bel ke X (1.0.30), digabung
  // sesudah sasaran mention, tetap maks 1 bel per anggota.
  hubTargetBelBalasan(msg, pesanAsal, members).forEach((m) => {
    if (sudahTarget.has(m)) return;
    sudahTarget.add(m);
    hasil.push(m);
  });
  return hasil;
}

/*
 * Sasaran ANTAR-BANGUN kiriman Pian (1.0.26, amendemen 2 —
 * aturan @ lama pemilik dari mode relay: "@Nama -> hanya
 * anggota itu; tanpa @ -> semua"). Bila isi pesan memuat
 * mention eksplisit yang cocok ke anggota grup, sasaran =
 * HANYA anggota yang disebut; tanpa mention yang cocok ->
 * semua anggota grup (perilaku 1.0.25 persis). Pemindaian
 * memakai parser mention yang sudah ada (routerScanMentions
 * — berbasis nama tampil, persis bentuk "@Nama" yang
 * ditulis composer aplikasi). Mention ke manohara
 * DIABAIKAN sebagai sasaran bel (akun pemilik sendiri di
 * aplikasi ini): pesan yang hanya menyebut @manohara
 * membunyikan bel ke siapa-siapa — tapi tetap dianggap
 * ber-mention, jadi TIDAK jatuh ke siaran semua anggota.
 * ('@pian' tidak pernah cocok ke anggota mana pun.)
 */
function hubSasaranBangun(isiPesan, anggotaGrup, penulisAsal) {
  const grup = anggotaGrup || [];
  // '@all'/'@semua' (1.0.27): semua anggota grup — efeknya
  // sama seperti pesan tanpa mention, dan menimpa mention
  // nama lain yang ikut tertulis.
  if (hubAdaMentionAll(isiPesan)) return grup;
  const disebut = routerScanMentions(isiPesan, grup, null);
  if (!disebut.length) return grup;
  const hasil = disebut.filter((m) => hubSlugAnggota(m) !== 'manohara');
  // BALAS-KUTIP (1.0.30): bila kiriman Pian ini membalas
  // pesan seorang anggota grup, penulis asalnya ikut
  // dibangunkan — diperlakukan persis seperti di-mention,
  // walau isi pesannya hanya menyebut anggota lain. Penulis
  // manohara tetap tidak pernah dibangunkan (akun pemilik).
  if (penulisAsal && grup.indexOf(penulisAsal) >= 0 &&
      hubSlugAnggota(penulisAsal) !== 'manohara' && hasil.indexOf(penulisAsal) < 0) {
    hasil.push(penulisAsal);
  }
  return hasil;
}

/*
 * Paging riwayat hub (1.0.26, amendemen 3) — murni. Hub
 * membalas SATU GET dengan semua pesan sesudah `since`
 * (maks 200) dan handler-nya mengambil mention per pesan
 * (satu subrequest per pesan), jadi jendela berisi ±50+
 * pesan selalu gagal 500 "Too many subrequests"; tidak ada
 * parameter ukuran halaman dari klien. Yang bisa dilakukan
 * aplikasi: probe `since` naik sampai jendela ekor cukup
 * kecil untuk lolos, lalu persempit biner. Jadwal probe:
 * mulai 16, dua kali lipat tiap gagal.
 */
function hubSinceProbeBerikut(since) {
  const s = Number(since) || 0;
  return s <= 0 ? 16 : s * 2;
}

/* Titik tengah jendela penyempitan biner [gagal, lolos). */
function hubSinceSempit(gagal, lolos) {
  return Math.floor(((Number(gagal) || 0) + (Number(lolos) || 0)) / 2);
}

/* Penyempitan selesai bila jendela tinggal <= 1: since
 * lolos sekarang adalah yang terkecil yang diketahui
 * selamat — ekor yang terpulihkan sudah maksimal. */
function hubProbeSempitSelesai(gagal, lolos) {
  return (Number(lolos) || 0) - (Number(gagal) || 0) <= 1;
}

/* Ambang "dekat dasar" feed hub: sisa gulir di bawah
 * viewport <= angka ini dianggap user sedang menempel di
 * pesan terbaru. */
const HUB_SCROLL_AMBANG_PX = 120;

/*
 * Keputusan scroll feed hub SESUDAH render ulang (1.0.26,
 * amendemen bug scroll) — murni. Feed hub dirender ulang
 * tiap putaran polling ±5 detik; tanpa keputusan ini
 * tampilan selalu melompat ke pesan terbaru walau user
 * sedang scroll ke atas membaca riwayat. Hasilnya:
 * - 'bawah': ikut ke pesan terbaru + sembunyikan pil.
 * - 'tahan': pertahankan posisi scroll persis + tampilkan
 *   pil "Pesan baru ↓" (ada pesan baru selagi user di atas).
 * - 'tetap': pertahankan posisi, pil tidak berubah (tidak
 *   ada pesan baru; render ulang karena sebab lain).
 * paksaBawah (grup baru dibuka / kiriman user sendiri)
 * selalu 'bawah'. sebelum = metrik scroll SEBELUM render
 * ({scrollTop, scrollHeight, clientHeight}) atau null
 * (render pertama / grup berganti) -> 'bawah'.
 */
function hubKeputusanScroll(sebelum, adaPesanBaru, paksaBawah) {
  if (paksaBawah || !sebelum) return 'bawah';
  const sisa = sebelum.scrollHeight - sebelum.scrollTop - sebelum.clientHeight;
  if (sisa <= HUB_SCROLL_AMBANG_PX) return 'bawah';
  return adaPesanBaru ? 'tahan' : 'tetap';
}

/* Token TIDAK PERNAH ditampilkan penuh sesudah disimpan:
 * yang tampil di pengaturan hanya samaran ini (awalan pendek
 * + titik-titik + 2 huruf terakhir). */
function hubTokenTersamar(token) {
  const t = String(token || '');
  if (!t) return '';
  if (t.length <= 8) return '••••••••';
  return t.slice(0, 5) + '••••••' + t.slice(-2);
}

/*
 * ============ BERBAGI FILE (1.0.29) ============
 * Perintah pemilik: "gambar/file/dll bisa dikirim semua ke
 * grup" — Mode Hub kini mengangkut file BENERAN: aplikasi
 * mengunggah file ke hub (POST /files, token Pian), hub
 * menyimpannya di Supabase Storage dan membalas tautan
 * publik; pesan hub kemudian membawa field attachment
 * {url, name, mime, size}. Batasnya 30 MB (keputusan pemilik
 * 2026-12-04) — di atas itu ditolak SEBELUM diunggah, di
 * aplikasi maupun di hub. Helper di bawah murni semua.
 */
const HUB_LAMPIRAN_MAKS = 30 * 1024 * 1024;

/* Penolakan ukuran lampiran hub — murni: di atas 30 MB
 * ditolak; tepat 30 MB masih boleh. */
function hubLampiranDitolak(size) {
  const s = Number(size);
  return !isFinite(s) || s < 0 || s > HUB_LAMPIRAN_MAKS;
}

/* Payload POST /files dari lampiran ter-stage aplikasi
 * ({name, mime, dataUrl}): data URL "data:<mime>;base64,...."
 * dipecah menjadi {name, mime, data} persis bentuk yang
 * diterima hub. null bila dataUrl bukan base64. */
function hubBerkasDariDataUrl(att) {
  if (!att || typeof att.dataUrl !== 'string') return null;
  const m = att.dataUrl.match(/^data:([^;,]*);base64,([\s\S]*)$/);
  if (!m) return null;
  return {
    name: String(att.name || 'file'),
    mime: m[1] || String(att.mime || 'application/octet-stream'),
    data: m[2]
  };
}

/* Ukuran tampil Bahasa Indonesia: "512 B", "12,0 KB",
 * "1,5 MB" — koma desimal, satu angka di belakang koma. */
function hubUkuranTampil(size) {
  const s = Number(size) || 0;
  if (s < 1024) return s + ' B';
  const kb = s / 1024;
  if (kb < 1024) return kb.toFixed(1).replace('.', ',') + ' KB';
  return (kb / 1024).toFixed(1).replace('.', ',') + ' MB';
}

/* Baris lampiran untuk teks antar-bangun/bel (1.0.29):
 * anggota menerima bel di chat relay-nya (teks saja), jadi
 * tautan file ditulis utuh di badan teks bel — dari sana ia
 * bisa membuka file-nya. '' bila tak ada lampiran/tautan. */
function hubTeksLampiran(att) {
  if (!att || !att.url) return '';
  return '\n[Lampiran: ' + String(att.name || 'file') + ' (' + hubUkuranTampil(att.size) + ') — ' + String(att.url) + ']';
}

/* Escape HTML lokal blok ini (blok helper diekstrak sendiri
 * oleh test — tidak boleh bergantung pada esc global). */
function hubEscTeks(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* Isi pesan feed hub -> HTML: teks di-escape, URL http(s)
 * polos menjadi tautan yang bisa diklik. Tanda baca
 * penutup kalimat di ujung URL tidak ikut terbungkus. */
function hubLinkify(teks) {
  const s = String(teks || '');
  const re = /https?:\/\/[^\s<>"']+/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(s)) !== null) {
    out += hubEscTeks(s.slice(last, m.index));
    const mentah = m[0];
    const url = mentah.replace(/[.,;:!?)\]]+$/, '');
    out += '<a href="' + hubEscTeks(url) + '" target="_blank" rel="noreferrer">' + hubEscTeks(url) + '</a>' +
      hubEscTeks(mentah.slice(url.length));
    last = m.index + mentah.length;
  }
  return out + hubEscTeks(s.slice(last));
}

/* Pratinjau lampiran di feed hub — murni: gambar tampil
 * sebagai gambar (klik = buka penuh), video sebagai pemutar,
 * tipe lain sebagai chip file (nama + ukuran) yang membuka
 * tautannya. '' bila pesan tak ber-lampiran. */
function hubLampiranHtml(att) {
  if (!att || !att.url) return '';
  const url = hubEscTeks(att.url);
  const nama = hubEscTeks(att.name || 'file');
  const mime = String(att.mime || '');
  if (mime.indexOf('image/') === 0) {
    return '<a href="' + url + '" target="_blank" rel="noreferrer"><img class="msg-media" alt="' + nama + '" src="' + url + '"></a>';
  }
  if (mime.indexOf('video/') === 0) {
    return '<video class="msg-media" controls preload="metadata" src="' + url + '"></video>';
  }
  return '<div><a class="hub-file-chip" href="' + url + '" target="_blank" rel="noreferrer">📎 ' + nama + ' (' + hubUkuranTampil(att.size) + ')</a></div>';
}

/*
 * ============ REAKSI + BALAS-KUTIP (1.0.30) ============
 * Perintah pemilik (2026-12-04 21:54): "di grup bisa ada
 * kek gini gak beb?" (menu reaksi Balas/Salin/Bagikan ala
 * WhatsApp) + "jadi enak bales nya gak perlu pake @ dan
 * agent tau" — membalas pesan tertentu harus mengebel
 * penulis aslinya TANPA mention. Helper di bawah murni
 * semua; mesinnya menunggangi jalur yang sudah ada (POST
 * /messages reply_to hub, bel hubDeteksiBel, antar-bangun
 * hubSasaranBangun).
 */

/* Deretan emoji reaksi cepat di menu pesan. Tombol "+"
 * di menu membuka isian emoji bebas (maks 16 karakter,
 * sama dengan batas hub). */
const HUB_EMOJI_REAKSI = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/* Potongan teks satu baris untuk kutipan/daftar: spasi
 * dirapikan, dipotong ke maks + elipsis. Murni. */
function hubPotongTeks(teks, maks) {
  const s = String(teks || '').replace(/\s+/g, ' ').trim();
  const m = Number(maks) || 90;
  return s.length > m ? s.slice(0, m - 1) + '…' : s;
}

/* Cari pesan per id numerik di daftar feed. Murni. */
function hubCariPesan(daftar, id) {
  const target = Number(id);
  if (!isFinite(target)) return null;
  return (daftar || []).find((m) => m && Number(m.id) === target) || null;
}

/* Strip kutipan di atas balon balasan — murni: nama penulis
 * pesan asal + potongan isinya; klik strip melompat ke
 * pesan asal (data-lompat; pengikatnya di render). Pesan
 * asal tidak ada di feed (riwayat terpotong) -> strip
 * jujur "pesan asal tidak tampil di feed ini". '' bila
 * pesan bukan balasan. */
function hubStripKutipanHtml(msg, pesanAsal, members, ownerName) {
  if (!msg || !msg.replyTo) return '';
  const nama = pesanAsal ? hubNamaTampil(pesanAsal, members, ownerName) : 'Pesan';
  const isi = pesanAsal
    ? hubPotongTeks(pesanAsal.body || (pesanAsal.attachment ? '[Lampiran: ' + (pesanAsal.attachment.name || 'file') + ']' : ''), 90)
    : 'pesan asal tidak tampil di feed ini';
  return '<div class="msg-quote" data-lompat="' + Number(msg.replyTo) + '" title="Klik untuk melompat ke pesan asal">' +
    '<span class="msg-quote-nama">' + hubEscTeks(nama) + '</span> ' + hubEscTeks(isi) + '</div>';
}

/* Chip reaksi di bawah balon — murni: satu chip per emoji
 * (emoji + jumlah pemberi); judul chip = nama para pemberi;
 * chip yang memuat reaksi SAYA berclass 'saya'. Klik chip
 * men-toggle reaksi itu (pengikatnya di render).
 * reaksiPesan = [{emoji, members:[slug]}]. */
function hubReaksiHtml(reaksiPesan, members, ownerName, slugSaya) {
  const chips = (reaksiPesan || []).filter((r) => r && r.emoji && (r.members || []).length);
  if (!chips.length) return '';
  const namaSlug = (slug) => slug === 'pian'
    ? (ownerName || 'Pian')
    : ((hubCariAnggota(slug, members) || {}).name || slug);
  return '<div class="hub-reaksi">' + chips.map((r) =>
    '<button type="button" class="hub-reaksi-chip' + (r.members.indexOf(slugSaya) >= 0 ? ' saya' : '') +
    '" data-reaksi="' + hubEscTeks(r.emoji) + '" title="' + hubEscTeks(r.members.map(namaSlug).join(', ')) + '">' +
    hubEscTeks(r.emoji) + ' ' + r.members.length + '</button>'
  ).join('') + '</div>';
}

/* Toggle reaksi SAYA secara lokal (optimistis) — murni:
 * slug saya belum ada di emoji itu -> ditambah; sudah ada
 * -> dilepas; entri yang kosong hilang. Daftar lain tidak
 * berubah. Mengembalikan daftar BARU. */
function hubToggleReaksiLokal(reaksiPesan, emoji, slugSaya) {
  const slug = String(slugSaya || '');
  const hasil = [];
  let ketemu = false;
  (reaksiPesan || []).forEach((r) => {
    if (!r || !r.emoji) return;
    if (r.emoji !== emoji) { hasil.push({ emoji: r.emoji, members: (r.members || []).slice() }); return; }
    ketemu = true;
    const sebelum = r.members || [];
    const members = sebelum.indexOf(slug) >= 0
      ? sebelum.filter((s) => s !== slug)
      : sebelum.concat([slug]);
    if (members.length) hasil.push({ emoji: r.emoji, members });
  });
  if (!ketemu && slug) hasil.push({ emoji: String(emoji), members: [slug] });
  return hasil;
}

/* Balasan GET /reactions hub ([{messageId, emoji, members}])
 * -> peta {idPesan: [{emoji, members}]} untuk feed. Murni. */
function hubGabungReaksi(daftar) {
  const peta = {};
  (daftar || []).forEach((r) => {
    if (!r || typeof r.messageId !== 'number' || !r.emoji) return;
    if (!peta[r.messageId]) peta[r.messageId] = [];
    peta[r.messageId].push({
      emoji: String(r.emoji),
      members: Array.isArray(r.members) ? r.members.map(String) : []
    });
  });
  return peta;
}

/*
 * Sasaran bel DARI BALASAN (1.0.30) — murni: pesan yang
 * membalas (replyTo) pesan anggota X mengebel X, seolah X
 * di-mention — "agent tau" tanpa perlu @. Syarat kerasnya:
 * - pesanAsal harus pesan yang dirujuk persis (id cocok);
 * - penulis asal adalah anggota (bukan 'pian' — pemilik
 *   tidak punya bel; bukan pengirim sendiri; bukan
 *   manohara — akun pemilik di aplikasi ini, tidak pernah
 *   dibel, persis aturan mention);
 * - penulis asal harus terpetakan ke anggota aplikasi.
 * Di luar itu -> [] (balasan ke pesan Pian, ke pesan
 * sendiri, atau asal tak dikenal tidak membel siapa pun).
 */
function hubTargetBelBalasan(msg, pesanAsal, members) {
  if (!msg || !msg.replyTo || !pesanAsal) return [];
  if (Number(pesanAsal.id) !== Number(msg.replyTo)) return [];
  const penulis = String(pesanAsal.sender || '').toLowerCase();
  const pengirim = String(msg.sender || '').toLowerCase();
  if (!penulis || penulis === 'pian' || penulis === 'manohara' || penulis === pengirim) return [];
  const m = hubCariAnggota(penulis, members);
  return m ? [m] : [];
}
/*mp-hub-helpers-end*/

/*
 * ================= SLOT AKUN 6–10 (1.0.31) — helper murni =================
 * Perintah pemilik (2026-12-05 23:43): "Coba di mac tambah
 * biar bisa 10 akun beb" — pola yang sama dengan slot 6–10
 * Android 1.3.0, dipindah ke Mac. Lima akun lama TIDAK berubah
 * sama sekali: partisi webview, data login, kalibrasi, relay,
 * bel, dan titik status mereka persis seperti 1.0.30. Yang
 * baru murni ADITIF: lima SLOT tambahan (nomor 6–10) yang
 * diikat ke anggota hub lewat POST /members.
 *
 * Model ikatannya: akun slot adalah anggota biasa di
 * state.members yang membawa dua bidang tambahan —
 * `slot` (nomor 6–10) dan `hubSlug` (slug RESMI terbitan
 * server; server yang membuat slug dari nama + sufiks
 * -2/-3 bila bentrok, jadi slug tidak pernah ditebak dari
 * nama). Ikatan slug<->slot hidup di objek anggota itu dan
 * tersimpan lewat save() yang sama seperti data lain —
 * store.js tidak berubah. Webview akun slot memakai partisi
 * persist:mp-akun-<id> yang sama seperti anggota lain, jadi
 * login/kalibrasi/bel/titik statusnya otomatis identik.
 *
 * Blok berpenanda ini MURNI (tanpa DOM/state/jaringan)
 * supaya bisa diuji headless (test/slot.test.js mengekstrak
 * blok ini persis seperti blok helper lain); mesinnya
 * (fetch, modal, render) hidup di bagian SLOT di bawah.
 */
/*mp-slot-helpers-start*/
const SLOT_TOTAL_MAKS = 10;
const SLOT_NOMOR = [6, 7, 8, 9, 10];
const SLOT_NAMA_MAKS = 40;
const SLOT_PERAN_MAKS = 60;
const SLOT_PERAN_BAWAAN = 'Anggota';

/* Validasi nama buat POST /members — kontrak server persis:
 * wajib, 1–40 karakter sesudah trim. */
function slotValidasiNama(nama) {
  const n = String(nama == null ? '' : nama).trim();
  if (!n) return { ok: false, nama: '', galat: 'Nama wajib diisi (1–' + SLOT_NAMA_MAKS + ' karakter).' };
  if (n.length > SLOT_NAMA_MAKS) return { ok: false, nama: n, galat: 'Nama kepanjangan: ' + n.length + ' karakter (maks ' + SLOT_NAMA_MAKS + ').' };
  return { ok: true, nama: n, galat: '' };
}

/* Validasi peran — opsional; kosong = bawaan server
 * ("Anggota"); terisi = maks 60 karakter sesudah trim. */
function slotValidasiPeran(peran) {
  const p = String(peran == null ? '' : peran).trim();
  if (!p) return { ok: true, peran: '', galat: '' };
  if (p.length > SLOT_PERAN_MAKS) return { ok: false, peran: p, galat: 'Peran kepanjangan: ' + p.length + ' karakter (maks ' + SLOT_PERAN_MAKS + ').' };
  return { ok: true, peran: p, galat: '' };
}

/* Nomor slot (6–10) yang sudah terikat ke akun lokal. */
function slotNomorTerpakai(members) {
  const pakai = new Set();
  (members || []).forEach((m) => {
    if (m && SLOT_NOMOR.indexOf(m.slot) >= 0) pakai.add(m.slot);
  });
  return SLOT_NOMOR.filter((n) => pakai.has(n));
}

/* Slot kosong terkecil untuk akun berikutnya, atau null
 * bila TIDAK bisa tambah: total akun sudah 10, atau kelima
 * nomor slot sudah terikat. Inilah keputusan "penuh" yang
 * dipakai alur tambah SEBELUM hub dipanggil — penuh berarti
 * berhenti di aplikasi, tidak ada anggota yatim di server. */
function slotKosongBerikutnya(members) {
  const daftar = members || [];
  if (daftar.length >= SLOT_TOTAL_MAKS) return null;
  const pakai = new Set(slotNomorTerpakai(daftar));
  for (const n of SLOT_NOMOR) { if (!pakai.has(n)) return n; }
  return null;
}

function slotPenuh(members) {
  return slotKosongBerikutnya(members) === null;
}

/* Badan POST /members: { name } selalu; { role } hanya bila
 * pemilik mengisi peran (kosong = bawaan server berlaku). */
function slotPayloadAnggota(nama, peran) {
  const body = { name: String(nama == null ? '' : nama).trim() };
  const p = String(peran == null ? '' : peran).trim();
  if (p) body.role = p;
  return body;
}

/* Baca respons POST /members (201): { member: {slug, name,
 * role}, token }. Token polos hanya muncul di respons ini,
 * sekali — helper ini mengekstraknya untuk ditampilkan
 * sekali oleh pemanggil; token TIDAK pernah disimpan.
 * Respons cacat (slug/token hilang) -> null. */
function slotHasilBuat(data) {
  if (!data || !data.member) return null;
  const slug = typeof data.member.slug === 'string' ? data.member.slug : '';
  const token = typeof data.token === 'string' ? data.token : '';
  if (!slug || !token) return null;
  return {
    slug,
    name: typeof data.member.name === 'string' && data.member.name ? data.member.name : slug,
    role: typeof data.member.role === 'string' && data.member.role ? data.member.role : SLOT_PERAN_BAWAAN,
    token
  };
}

/* Slug lokal dari nama anggota aplikasi (aturan yang sama
 * dengan hubCariAnggota: nama depan, atau nama lengkap
 * terslug) — dipakai menilai apakah anggota hub sudah punya
 * jendela lokal walau tanpa bidang hubSlug (lima akun lama). */
function slotSlugNama(name, lengkap) {
  if (typeof name !== 'string') return '';
  const kecil = name.toLowerCase();
  if (lengkap) return kecil.replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  return kecil.split(/\s+/)[0].replace(/[^a-z0-9-]/g, '');
}

/* Apakah anggota hub ini sudah terikat ke akun lokal?
 * Terikat bila ada akun lokal yang hubSlug-nya persis slug
 * ini, atau slug namanya (depan/lengkap) cocok — lima akun
 * lama terikat lewat nama, akun slot lewat hubSlug. */
function slotSudahTerikat(hubMember, members) {
  const slug = String((hubMember && hubMember.slug) || '').toLowerCase();
  if (!slug) return false;
  return (members || []).some((m) => {
    if (!m) return false;
    // Akun ber-hubSlug identitasnya terpaku (lihat
    // hubCariAnggota): hanya slug persisnya yang mengikat;
    // nama tidak dipakai menilai akun ini.
    if (typeof m.hubSlug === 'string' && m.hubSlug) return m.hubSlug.toLowerCase() === slug;
    return slotSlugNama(m.name, false) === slug || slotSlugNama(m.name, true) === slug;
  });
}

/* Anggota hub yang BELUM ada jendelanya di Mac ini — buat
 * daftar jujur di UI. Pemilik sendiri ('pian') dilewati:
 * ia bukan akun yang dibuka jendelanya. */
function slotAnggotaTanpaJendela(hubMembers, members) {
  return (hubMembers || []).filter((h) => {
    if (!h || typeof h.slug !== 'string' || !h.slug) return false;
    if (h.slug.toLowerCase() === 'pian') return false;
    return !slotSudahTerikat(h, members);
  }).map((h) => ({ slug: h.slug, name: h.name || h.slug, role: h.role || SLOT_PERAN_BAWAAN }));
}

/* Bentuk objek anggota lokal untuk akun slot baru. Bidang
 * persona/foto diisi pemanggil (persona dari buatPersona
 * aplikasi, foto mulai null) — helper ini hanya memaku
 * bidang ikatan + tampilannya. */
function slotBentukMemberLokal(idBaru, nomorSlot, hasil, warna) {
  return {
    id: idBaru,
    name: hasil.name,
    role: hasil.role,
    color: warna,
    hubSlug: hasil.slug,
    slot: nomorSlot,
    personaSent: false,
    photo: null
  };
}
/*mp-slot-helpers-end*/

let mentionState = null; // { start, items: [member...], active: index } | null

function mentionGroupMembers() {
  const g = groupById(currentGroupId);
  if (!g) return [];
  return g.memberIds.map(memberById).filter(Boolean);
}

function closeMentionPopup() {
  mentionState = null;
  const p = $('#mention-popup');
  if (p) {
    p.classList.add('hidden');
    p.innerHTML = '';
  }
}

function renderMentionPopup() {
  const p = $('#mention-popup');
  if (!p) return;
  if (!mentionState || !mentionState.items.length) {
    p.classList.add('hidden');
    p.innerHTML = '';
    return;
  }
  p.innerHTML = '';
  mentionState.items.forEach((m, i) => {
    const item = document.createElement('div');
    item.className = 'mention-item' + (i === mentionState.active ? ' active' : '');
    item.innerHTML =
      '<span class="avatar" style="' + avatarStyle(m) + '">' + avatarInner(m) + '</span>' +
      '<span class="mention-name">' + esc(m.name) + '</span>' +
      '<span class="mention-role">' + esc(m.role || '') + '</span>';
    // mousedown (bukan click): pilihan terjadi sebelum textarea blur.
    item.addEventListener('mousedown', (e) => {
      e.preventDefault();
      pilihMention(m);
    });
    p.appendChild(item);
  });
  p.classList.remove('hidden');
}

function updateMentionPopup() {
  const input = $('#composer-input');
  if (!input || currentView !== 'grup') { closeMentionPopup(); return; }
  const found = mentionQueryAt(input.value, input.selectionStart);
  if (!found) { closeMentionPopup(); return; }
  const items = filterMentionMembers(mentionGroupMembers(), found.query);
  // Entri @all (1.0.27): mention semu "all — semua anggota"
  // selalu di baris pertama selama query-nya awalan 'all'
  // atau 'semua'; memilihnya menyisipkan "@all " persis
  // seperti mention anggota biasa (pilihMention generik).
  const qAll = found.query.toLowerCase();
  if ('all'.startsWith(qAll) || 'semua'.startsWith(qAll)) {
    items.unshift({ id: '__all__', name: 'all', role: 'semua anggota', color: '#555' });
  }
  if (!items.length) { closeMentionPopup(); return; }
  const active = (mentionState && mentionState.start === found.start)
    ? Math.min(mentionState.active, items.length - 1)
    : 0;
  mentionState = { start: found.start, items, active };
  renderMentionPopup();
}

function pilihMention(member) {
  const input = $('#composer-input');
  if (!input || !member) return;
  const start = mentionState ? mentionState.start : input.selectionStart;
  const caret = input.selectionStart;
  const sisip = '@' + member.name + ' ';
  input.value = input.value.slice(0, start) + sisip + input.value.slice(caret);
  const pos = start + sisip.length;
  input.focus();
  try { input.setSelectionRange(pos, pos); } catch (e) { /* abaikan */ }
  closeMentionPopup();
}

/*
 * KAMERA DIAGNOSTIK PANEN (1.0.8; info kolektor 1.0.9; anti-senyap
 * 1.0.10): setiap timeout panen menulis berkas
 * panen-gagal-<anggota>-<timestamp>.txt ke folder data aplikasi
 * (lewat window.api.writeDiag -> Store.writeDiag), berisi struktur
 * halaman yang benar-benar dilihat pemanen: teks terkirim,
 * ringkasan penemuan global kolektor (sebelum kirim + polling
 * terakhir: jumlah elemen cocok tanda tangan di seluruh dokumen vs
 * baris terkumpul + deskripsi wadah terpilih), rantai kolektor
 * 1.0.10 (kolektor aktif + jumlah baris tiap kolektor), status
 * watchdog keras, beforeSet (maks 40 baris), baris polling
 * terakhir beserta status penilaiannya per baris (maks 40), status
 * pengamat hidup, dan hasil pembaca cadangan (jangkar). Kegagalan
 * panen berikutnya bisa dibedah dari berkasnya, bukan dari tebakan.
 * DUMP STRUKTUR DOM (1.0.16): tiap berkas kini juga memuat dump
 * struktur DOM snapshot sebelum kirim + polling terakhir — wadah
 * kandidat yang dipertimbangkan kolektor daftar (tag/kelas/jumlah
 * anak, bisa-scroll, memuat node balasan kalibrasi, tingkat dari
 * kolom ketik, mana yang terpilih), baris yang benar-benar
 * diekstrak kolektor (maks 15 baris, 200 karakter pertama), baris
 * yang dibuang kolektor + alasannya, dan URL/judul webview saat
 * itu. Tujuannya: kegagalan berikutnya bisa didiagnosis dari
 * berkasnya sendiri, tanpa pemilik membawa berkas apa pun.
 * ANTI-SENYAP (1.0.10): fungsi ini dipanggil dari jalur finally
 * pemanggil dan TIDAK PERNAH melempar; hasilnya objek
 * { nama, sebab } — nama berkas bila tertulis, atau sebab
 * kegagalannya bila tidak, supaya catatan feed menyebut kegagalan
 * tulis itu secara eksplisit. Nol kegagalan senyap: ronde
 * "@Manohara HEI" 22:07 di 1.0.9 berakhir tanpa berkas dan tanpa
 * penjelasan apa pun.
 */
function slugNama(name) {
  return String(name || 'anggota').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'anggota';
}

async function tulisDiagPanen(m, info) {
  try {
    if (!window.api || typeof window.api.writeDiag !== 'function') {
      return { nama: null, sebab: 'jembatan penulisan diagnostik (window.api.writeDiag) tidak tersedia di renderer' };
    }
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const nama = 'panen-gagal-' + slugNama(m.name) + '-' + ts + '.txt';
    const diag = info.diag || {};
    const potong = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').slice(0, 120);
    const potongP = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').slice(0, 400);
    // Penulis dump struktur DOM (1.0.16) — satu bentuk untuk dump
    // snapshot sebelum kirim (info.beforeMeta.domDump) dan dump
    // polling terakhir (diag.domDump).
    const tulisDump = (judulBagian, dump) => {
      lines.push('');
      lines.push(judulBagian + ':');
      if (!dump || typeof dump !== 'object') { lines.push('(tidak tercatat)'); return; }
      lines.push('URL webview: ' + (dump.url || '(tidak tercatat)'));
      lines.push('Judul webview: ' + (dump.title || '(tidak tercatat)'));
      const cands = Array.isArray(dump.candidates) ? dump.candidates : [];
      lines.push('Wadah kandidat daftar pesan (' + cands.length + ' dipertimbangkan):');
      if (!cands.length) lines.push('(tidak ada kandidat tercatat)');
      cands.forEach((c, i) => {
        lines.push((i + 1) + '. ' + (c.desc || '-') + ' — bisa-scroll: ' + (c.bisaScroll ? 'ya' : 'tidak') + ', memuat node balasan kalibrasi: ' + (c.adaBalasan ? 'ya' : 'tidak') + ', simpul berteks: ' + (c.teks == null ? '-' : c.teks) + ', tingkat dari kolom ketik: ' + (c.level == null ? '-' : c.level) + (c.terpilih ? ' — TERPILIH' : ''));
      });
      const sample = Array.isArray(dump.rowsSample) ? dump.rowsSample : [];
      lines.push('Baris yang diekstrak kolektor (' + sample.length + ' ditampilkan, maks 15, 200 karakter pertama):');
      if (!sample.length) lines.push('(tidak ada baris)');
      sample.forEach((t, i) => lines.push((i + 1) + '. ' + String(t).replace(/\s+/g, ' ').slice(0, 200)));
      const dibuang = Array.isArray(dump.dropped) ? dump.dropped : [];
      lines.push('Baris yang dibuang kolektor (' + dibuang.length + '):');
      if (!dibuang.length) lines.push('(tidak ada)');
      dibuang.forEach((d, i) => lines.push((i + 1) + '. "' + potong(d.teks) + '" — ' + (d.alasan || '')));
    };
    const lines = [];
    lines.push('DIAGNOSTIK PANEN GAGAL — Muse Productive v1.0.34');
    lines.push('Anggota: ' + m.name);
    lines.push('Grup: ' + (info.grup || '-'));
    lines.push('Waktu: ' + new Date().toLocaleString('id-ID'));
    lines.push('Pesan terkirim: "' + potong(info.sentText) + '"');
    // Status percakapan: sejak 1.0.11 diisi vonis gerbang
    // percakapan jalur; sejak 1.0.15 diisi hasil PENYIAPAN
    // sidik jari untuk panen (Relay.sidikJariUntukPanen) —
    // gerbang sebelum-kirim sudah tidak ada, jadi baris ini
    // kini membaca keadaan sidik jari jalur, bukan vonis
    // boleh-kirim.
    lines.push('Status percakapan: ' + (diag.percakapan || '(tidak diperiksa — kolom ketik ditemukan lewat pemanasan)'));
    // Sidik jari (1.0.14): hasil periksa sidik jari jalur di
    // daftar pesan — baris INI yang membedakan "percakapan
    // relay benar yang terbuka" dari "halaman/chat lain yang
    // terbuka" (pengganti baris-baris URL 1.0.12/1.0.13, yang
    // mati karena URL situs Muse tidak berubah antar
    // percakapan).
    lines.push('Sidik jari: ' + (diag.sidikJari || '(tidak diperiksa)'));
    lines.push('Sidik jari jangkar: ' + (diag.fingerprintAnchor ? '"' + potong(diag.fingerprintAnchor) + '"' : '(tidak tercatat)'));
    lines.push('Penjaga sidik jari (buka-kembali di tengah polling): ' + (diag.fingerprintGuard || 0) + ' kali');
    lines.push('Kolektor global (snapshot sebelum kirim): ' + (info.beforeMeta && info.beforeMeta.ringkas ? info.beforeMeta.ringkas : '(tidak tercatat)'));
    lines.push('Kolektor global (polling terakhir): ' + (diag.collector || '(tidak tercatat)'));
    lines.push('Kolektor aktif (polling terakhir): ' + (diag.collectorAktif || '(tidak tercatat)'));
    lines.push('Watchdog jalur: ' + (diag.watchdog || '(tidak tercatat)'));
    lines.push('Pengamat hidup: ' + (diag.observer || 'tidak tercatat') + ' (sinyal diterima selama menunggu: ' + (diag.signals || 0) + ', polling: ' + (diag.polls || 0) + ')');
    lines.push('Pembaca cadangan (jangkar): probe="' + potong(diag.probe) + '" lastRead="' + potong(diag.lastRead) + '" anchorText=' + (diag.anchorText ? '"' + potong(diag.anchorText) + '"' : 'jangkar tidak terbentuk'));
    // Panen jalur B — pratinjau daftar obrolan (1.0.20): status
    // jalur + teks pratinjau baseline (sebelum kirim) dan terakhir
    // (polling penutup), supaya timeout jalur B bisa dibedah dari
    // berkasnya sendiri: pratinjau diam sama sekali, atau bergerak
    // tapi segmennya tidak lolos pencocokan.
    lines.push('Panen jalur B (pratinjau daftar obrolan, 1.0.20): ' + (diag.jalurB || '(tidak tercatat)'));
    lines.push('Pratinjau baseline (segmen asisten terakhir sebelum kirim): ' + (diag.pratinjauBaseline ? '"' + potong(diag.pratinjauBaseline) + '"' : '(tidak ada segmen asisten di pratinjau baseline)'));
    lines.push('Pratinjau terakhir (segmen asisten terakhir pada polling penutup): ' + (diag.pratinjauTerakhir ? '"' + potong(diag.pratinjauTerakhir) + '"' : '(tidak ada segmen asisten terbaca)'));
    // Gerak pratinjau (1.0.22): vonis berubah/beku + teks mentah
    // pratinjau baseline/terakhir + hitungan baca snapshot yang
    // digantung guest — berkas berikutnya membuktikan geraknya
    // (atau diamnya), bukan menebak dari ketiadaan segmen seperti
    // berkas Luna 1.0.21.
    lines.push('Pratinjau berubah selama polling: ' + (diag.pratinjauBerubah ? 'ya' : 'tidak'));
    lines.push('Baca snapshot digantung guest (kelembutan batas baca jalur B): ' + (diag.pratinjauBacaTimeout || 0) + ' kali');
    lines.push('Teks pratinjau baseline: ' + (diag.pratinjauBaselineTeks ? '"' + potongP(diag.pratinjauBaselineTeks) + '"' : '(tidak ada baris pratinjau di baseline)'));
    lines.push('Teks pratinjau terakhir: ' + (diag.pratinjauTerakhirTeks ? '"' + potongP(diag.pratinjauTerakhirTeks) + '"' : '(tidak ada baris pratinjau terbaca)'));
    lines.push('');
    const before = Array.isArray(info.beforeRows) ? info.beforeRows : [];
    lines.push('BARIS SEBELUM KIRIM (beforeSet, ' + before.length + ' baris, ditampilkan maks 40):');
    before.slice(0, 40).forEach((t, i) => lines.push((i + 1) + '. ' + potong(t)));
    if (!before.length) lines.push('(snapshot sebelum kirim tidak tersedia)');
    lines.push('');
    const detail = Array.isArray(diag.rowsDetail) ? diag.rowsDetail : [];
    lines.push('BARIS PADA POLLING TERAKHIR (' + detail.length + ' baris, ditampilkan maks 40):');
    detail.slice(0, 40).forEach((d, i) => lines.push((i + 1) + '. [' + d.status + '] ' + potong(d.text)));
    if (!detail.length) lines.push('(tidak ada baris terbaca pada polling terakhir)');
    tulisDump('DUMP STRUKTUR DOM (snapshot sebelum kirim)', info.beforeMeta && info.beforeMeta.domDump);
    tulisDump('DUMP STRUKTUR DOM (polling terakhir)', diag.domDump);
    const hasilTulis = await window.api.writeDiag(nama, lines.join('\n'));
    if (!hasilTulis) {
      return { nama: null, sebab: 'proses utama mengembalikan kosong saat menulis ' + nama + ' (Store.writeDiag gagal — cek folder data aplikasi)' };
    }
    return { nama, sebab: '' };
  } catch (e) {
    return { nama: null, sebab: 'pengecualian saat menulis berkas diagnostik: ' + (e && e.message ? e.message : String(e)) };
  }
}

/*
 * RELAY GRUP OTOMATIS PENUH (1.0.3):
 * Pemilik cukup mengetik di grup + Enter/Kirim. Sesudah itu aplikasi
 * bekerja sendiri: pesan diantar ke sesi Muse TIAP anggota sasaran dan
 * semua balasan dipanen kembali ke feed grup — tanpa membuka ruang akun
 * siapa pun, tanpa klik tambahan per anggota. Webview tiap akun tetap
 * digerakkan relay walau sedang tidak ditampilkan (pemilik tetap di
 * layar grup); yang berpindah hanya status hidup per anggota di feed.
 * Balasan tiap anggota dipasang ke feed SEGERA setelah anggota itu
 * selesai menjawab, bukan menunggu seluruh ronde selesai. Anggota yang
 * balasannya tidak terpanen dalam batas waktu mendapat catatan menetap
 * di feed ("X belum menjawab") dan ronde lanjut ke anggota berikutnya.
 * Satu-satunya langkah manual yang tersisa: kalibrasi satu kali per akun.
 */
async function kirimGrup() {
  if (relayBusy) return;
  const g = groupById(currentGroupId);
  if (!g) return;
  const input = $('#composer-input');
  const text = input.value.trim();
  const att = stagedAttachment;
  if (!text && !att) return;

  // MODE HUB (1.0.25): grup ini tersambung ke hub — kirim =
  // POST ke hub sebagai pian lewat kirimGrupHub, NON-BLOCKING
  // (composer tidak pernah terkunci menunggu jawaban; pesan
  // tampil optimistis dan terkonfirmasi dari server). Relay
  // TIDAK jalan sama sekali di grup ini: tidak ada antar,
  // panen, ronde diskusi, atau router di bawah garis ini.
  if (hubModeAktif(g)) {
    if (!hubSiap()) {
      setRelayStatus('Mode Hub menyala tapi alamat hub / token Pian belum diisi — buka Pengaturan di sidebar. Pesanmu belum terkirim dan masih ada di kolom ketik.');
      return;
    }
    kirimGrupHub(g, text, att, kutipanComposer);
    return;
  }

  // PEMBATALAN RANTAI OLEH BOS (1.0.24; pengaman desain 8+9):
  // pesan baru Bos di grup ber-router membatalkan rantai aktif
  // grup itu — instruksi manusia terbaru tidak pernah mengantre
  // di belakang obrolan agen; mengetik persis "STOP" juga
  // menghentikan rantai dan teksnya sendiri tidak diteruskan
  // (itu perintah, bukan pesan). Catatan penutup sebabnya
  // ditulis mesin rantai saat ia membuka gulungannya. Selama
  // ronde + rantai berjalan composer memang terkunci relayBusy
  // (persis seperti ronde diskusi 1.0.22), jadi kendali hidup
  // di tengah rantai adalah tombol ⏹ Hentikan rantai; penjaga
  // ini menutup setiap jalan kirim yang terbuka selagi rantai
  // masih tercatat aktif.
  if (routerAktif(g) && rantaiAktif && rantaiAktif.groupId === g.id) {
    const stopPolos = !att && text.trim().toUpperCase() === 'STOP';
    batalkanRantaiAktif(stopPolos ? 'stop' : 'bos');
    if (stopPolos) {
      input.value = '';
      closeMentionPopup();
      return;
    }
  }

  const allMembers = g.memberIds.map(memberById).filter(Boolean);
  const members = parseMentionTargets(text, allMembers);
  const round = state.messages.filter((x) => x.groupId === g.id).reduce((mx, x) => Math.max(mx, x.round || 1), 1) + 1;

  // Teks yang diteruskan relay: pesan pemilik + (bila ada lampiran)
  // keterangan lampiran yang jujur — anggota menerima jenis + nama file,
  // bukan file aslinya (lihat catatan KEJUJURAN RELAY di prosesLampiran).
  let relayText = text;
  if (att) {
    const jenis = att.mime.indexOf('video/') === 0 ? 'video' : 'foto';
    relayText = (text ? text + '\n\n' : '') +
      '[Lampiran ' + jenis + ': "' + att.name + '" — file ini tampil di feed grup Muse Productive di aplikasi. Dari sesi chat ini kamu hanya menerima keterangan lampirannya, bukan file aslinya; tanggapi berdasarkan konteks pesan Pian.]';
  }

  // LABEL PENGIRIM ROUTER (1.0.24): hanya bila router grup ini
  // menyala, pesan pemilik diantar berlabel "[<nama grup> — dari
  // Pian]" (DESAIN-ROUTER-AGEN 1.3) — obat kebingungan identitas
  // yang ditemukan pemilik sendiri: tanpa label, semua pesan
  // yang masuk ke akun anggota terbaca sebagai pesan pemilik
  // akun. Router mati: antarText === relayText persis, perilaku
  // 1.0.22 utuh sampai ke byte terakhir yang terkirim.
  const antarText = routerAktif(g) ? routerLabelPesan(g.name, 'Pian', relayText) : relayText;

  const ownerMsg = { groupId: g.id, senderType: 'owner', memberId: null, body: text, round, verified: false };
  if (att) ownerMsg.attachment = att;
  addMessageToState(ownerMsg);
  save();
  input.value = '';
  closeMentionPopup();
  stagedAttachment = null;
  renderLampiranChip();

  relayBusy = true;
  liveRound = { groupId: g.id, order: members.map((m) => m.id), statuses: {} };
  members.forEach((m) => { liveRound.statuses[m.id] = 'Menunggu giliran…'; });
  renderGroupFeed();
  renderGroupComposerState();

  let terjawab = 0;
  const repliesByMember = {}; // memberId -> teks balasan ronde utama
  try {
    /*
     * RONDE PARALEL (1.0.7) — syarat pemilik: "ketika aku test di
     * grup, semua harus cepet ke kirim ke semua akun muse-nya —
     * realtime." Ronde lama berjalan satu-satu: antar -> tunggu
     * panen sampai 150 detik -> anggota berikutnya, jadi satu ronde
     * broadcast bisa memakan 5x waktu satu anggota. Kini ronde utama
     * berjalan dalam dua fase paralel:
     * - FASE ANTAR: tiap anggota punya JALUR SENDIRI (webview-nya
     *   sendiri) yang berjalan nyaris bersamaan — pemanasan,
     *   perkenalan persona (bila belum terkirim), baca baseline +
     *   kunci node baseline (1.0.7), isi kolom, Enter, verifikasi
     *   terkirim. Di dalam satu jalur urutannya tetap serial (tidak
     *   pernah ada dua operasi menulis ke webview yang sama
     *   bersamaan); antar jalur tidak saling menunggu. Kegagalan
     *   satu jalur dicatat di feed dan TIDAK membatalkan jalur lain.
     * - FASE PANEN: semua pemanen berjalan bersamaan; batas 150
     *   detik per anggota berjalan paralel — total satu ronde
     *   kira-kira waktu SATU anggota, bukan 5x lipat. Tiap balasan
     *   yang terpanen langsung dipasang ke feed begitu mendarat;
     *   kartu status hidup per anggota menutup satu-satu.
     * Ronde diskusi tetap berjalan SESUDAH ronde utama selesai
     * (semua anggota terpanen atau timeout), memakai balasan yang
     * berhasil terpanen, dengan aturan tepat-satu-kali yang sama.
     */
    const lanes = await Promise.all(members.map(async (m) => {
      const wv = ensureWebview(m);
      const calib = calibOf(m.id);
      const lane = { m, wv, calib, ok: false, baseline: '', baselineNodeKey: '', diag: {}, beforeRows: null, beforeMeta: null, fingerprint: null };
      try {
        // PEMANASAN (1.0.4): webview anggota bisa jadi baru dibuat di
        // baris ensureWebview di atas dan halaman Muse-nya belum
        // termuat — tunggu kolom ketik kalibrasi BENAR-BENAR muncul
        // sebelum mengantar apa pun. Status "Menyiapkan …" membuat
        // tahap ini terlihat di feed, bukan terasa macet.
        setLiveStatus(m.id, 'Menyiapkan ' + m.name + '…');
        setRelayStatus('Menyiapkan sesi ' + m.name + '…');
        // PEMANASAN (perilaku versi yang terbukti mengantar,
        // dikembalikan 1.0.15): tunggu kolom ketik kalibrasi
        // muncul (satu muat ulang bila perlu). Hasilnya TIDAK
        // dipakai untuk membatalkan antar — sendWithRetry punya
        // jalur pemulihannya sendiri; pemanasan hanya membuat
        // antar pertama biasanya langsung berhasil.
        await Relay.warmUp(wv, calib, { timeout: 15000 });
        // PENYIAPAN SIDIK JARI UNTUK PANEN (1.0.15) — BUKAN
        // gerbang: sidik jari TURUN PANGKAT jadi penjaga PANEN
        // saja. Gerbang 1.0.14 (ensureFingerprintConversation —
        // "verifikasi dulu, baru kirim") DIBUANG: bukti lapangan
        // ronde 00:17 menunjukkan ia menahan pengiriman ke
        // KELIMA akun (vonis seragam "belum ada sidik jari
        // percakapan" — kalibrasi warisan hanya menyimpan
        // selector, teks jangkarnya memang tidak ada di file
        // data) sampai NOL pesan terkirim, padahal di versi
        // <= 1.0.12 pengiriman selalu jalan. Kini sidik jari
        // disiapkan sebaik mungkin (tersimpan -> periksa cepat
        // di daftar pesan; belum ada -> tangkap dari percakapan
        // yang sedang terbuka), lalu pengiriman BERJALAN APA
        // PUN HASILNYA — webview di layar awal pun tetap
        // diantar seperti versi lama. Vonis sidik jari hanya
        // hidup di status panen + berkas diagnostik, tidak
        // pernah membatalkan antar yang sudah terjadi.
        const sj = await Relay.sidikJariUntukPanen(wv, calib);
        lane.diag.percakapan = 'sidik jari untuk panen: ' + sj.status + ' (pengiriman tidak menunggu sidik jari — 1.0.15)';
        lane.diag.sidikJari = sj.fingerprint
          ? (sj.found ? 'ketemu di daftar pesan' : 'tidak ketemu di daftar pesan')
          : 'tidak diperiksa (belum ada sidik jari)';
        if (sj.fingerprint) {
          lane.fingerprint = sj.fingerprint;
          lane.diag.fingerprintAnchor = sj.fingerprint.anchorText || '';
          if (!calib.fingerprint || calib.fingerprint.anchorText !== sj.fingerprint.anchorText) {
            calib.fingerprint = sj.fingerprint;
            calib.anchorText = sj.fingerprint.anchorText;
            delete calib.url;
            save();
            updateAkunStatus();
          }
        }
        setLiveStatus(m.id, 'Menghubungi sesi Muse ' + m.name + '…');
        if (!m.personaSent) {
          setLiveStatus(m.id, 'Mengirim perkenalan persona ke ' + m.name + '…');
          setRelayStatus('Mengirim perkenalan persona ke ' + m.name + '…');
          const basePersona = await Relay.readBaseline(wv, calib);
          await Relay.sendWithRetry(wv, calib, m.persona);
          await Relay.waitReply(wv, calib, { baseline: basePersona.text, baselineNodeKey: basePersona.nodeKey, timeout: 90000, sentText: m.persona, fingerprint: lane.fingerprint || null });
          m.personaSent = true;
          save();
        }
        setLiveStatus(m.id, 'Mengirim pesan ke sesi Muse ' + m.name + '…');
        const base = await Relay.readBaseline(wv, calib);
        lane.baseline = base.text;
        lane.baselineNodeKey = base.nodeKey;
        // SNAPSHOT SEBELUM KIRIM (1.0.8): himpunan baris halaman
        // saat ini adalah beforeSet strategi beda-himpunan. Snapshot
        // gagal (rows null) tidak menggagalkan antar — waitReply
        // jatuh ke pembaca jangkar cadangan.
        const snapLane = await Relay.snapshotRows(wv, calib);
        lane.beforeRows = snapLane.rows;
        lane.beforeMeta = snapLane.meta;
        await Relay.sendWithRetry(wv, calib, antarText);
        lane.ok = true;
        setLiveStatus(m.id, m.name + ' sedang menjawab…');
        setRelayStatus('Menunggu balasan ' + m.name + '… (balasan dipanen otomatis)');
      } catch (err) {
        setLiveStatus(m.id, null);
        addMessageToState({
          groupId: g.id, senderType: 'system', memberId: m.id, round, verified: false,
          body: 'Pesan gagal diantar ke ' + m.name + ': ' + err.message + ' Cek ruang akunnya (login + kalibrasi).'
        });
        save();
        renderGroupFeed();
        setRelayStatus('Gagal meneruskan ke ' + m.name + ' — anggota lain tetap berjalan.');
      }
      return lane;
    }));

    // FASE PANEN PARALEL (1.0.7): semua jalur yang antarnya berhasil
    // dipanen bersamaan; balasan dipasang ke feed begitu mendarat.
    await Promise.all(lanes.filter((l) => l.ok).map(async (lane) => {
      const m = lane.m;
      const wv = lane.wv;
      const calib = lane.calib;
      const reply = await Relay.waitReply(wv, calib, { baseline: lane.baseline, baselineNodeKey: lane.baselineNodeKey, timeout: 150000, sentText: antarText, diag: lane.diag, beforeRows: lane.beforeRows, beforeMeta: lane.beforeMeta, fingerprint: lane.fingerprint || null });
      if (reply) {
        terjawab += 1;
        repliesByMember[m.id] = reply;
        setLiveStatus(m.id, null); // kartu status digantikan balasan asli
        // Panen jalur B (1.0.20): balasan dari pratinjau daftar
        // obrolan yang terindikasi kepotong di sumbernya tetap
        // diposting apa adanya, dengan catatan jujur di bawahnya —
        // teks mentahnya sendiri (repliesByMember/personalSeen)
        // tidak diubah.
        const bodyReply = lane.diag && lane.diag.pratinjauKepotong
          ? reply + '\n(pratinjau kepotong — balasan ini dibaca dari pratinjau daftar obrolan; teks lengkapnya ada di ruang akun ' + m.name + ')'
          : reply;
        addMessageToState({ groupId: g.id, senderType: 'member', memberId: m.id, body: bodyReply, round, verified: true });
        personalSeen[m.id] = reply; // sinkronkan baseline pengawas personal: jangan dibunyikan dua kali
        bunyiNotif(); // (1.0.5) balasan masuk feed grup -> bunyi notifikasi
        save();
        renderGroupFeed();
        setRelayStatus('Balasan ' + m.name + ' masuk ✓');
      } else {
        setLiveStatus(m.id, null);
        // DETEKSI VOICE NOTE (1.0.5): tidak ada balasan teks yang
        // terpanen belum tentu anggota diam — akun yang menjawab
        // pakai voice note (suara) memang tidak meninggalkan teks
        // untuk dipanen. Periksa jenis balasan terakhir di halamannya
        // dulu: bila voice note, catat dengan jujur, bukan "belum
        // menjawab".
        const jenis = await Relay.probeReplyKind(wv, calib);
        if (jenis === 'voice') {
          addMessageToState({
            groupId: g.id, senderType: 'system', memberId: m.id, round, verified: false,
            body: m.name + ' menjawab dengan voice note — teksnya tidak bisa dipanen; minta dia menjawab teks. (Balasan suara terdeteksi di sesi Muse-nya; akunnya kemungkinan masih bawaan suara aktif.)'
          });
          save();
          renderGroupFeed();
          setRelayStatus(m.name + ' menjawab dengan voice note — tidak bisa dipanen sebagai teks, lanjut ke anggota berikutnya.');
        } else {
          // DIAGNOSTIK DIRI PANEN (1.0.6, diperdalam 1.0.7, kamera
          // 1.0.8): catatan timeout SELALU memuat teks terakhir yang
          // dibaca pemanen + baris jangkar pembaca cadangan (atau
          // "Jangkar panen: tidak terbentuk" — di 1.0.7 baris ini
          // hilang persis pada kasus yang paling membutuhkannya,
          // yaitu saat jangkar memang tidak pernah terbentuk) +
          // rujukan berkas diagnostik berisi struktur halaman
          // lengkap. Diagnostik PER JALUR (lane.diag): dengan ronde
          // paralel, diagnostik bersama bisa tertimpa jalur lain.
          const diagPanen = lane.diag || {};
          const terbaca = diagPanen.lastRead
            ? ' Pemanen terakhir membaca dari halamannya: "' + String(diagPanen.lastRead).replace(/\s+/g, ' ').slice(0, 120) + '".'
            : ' Pemanen tidak membaca balon apa pun dari halamannya.';
          const jangkar = diagPanen.anchorText
            ? ' Jangkar panen: probe "' + String(diagPanen.probe || '').replace(/\s+/g, ' ').slice(0, 40) + '" berlabuh di node "' + String(diagPanen.anchorText).replace(/\s+/g, ' ').slice(0, 80) + '".'
            : ' Jangkar panen: tidak terbentuk.';
          const hasilDiag = await tulisDiagPanen(m, { grup: g.name, sentText: antarText, beforeRows: lane.beforeRows, beforeMeta: lane.beforeMeta, diag: diagPanen });
          // ANTI-SENYAP (1.0.10): rujukan berkas ATAU sebab gagal
          // tulisnya — salah satu WAJIB muncul di catatan; tidak ada
          // lagi catatan timeout yang diam soal diagnostiknya.
          const rujukanDiag = hasilDiag && hasilDiag.nama
            ? ' Rincian struktur halaman tersimpan di berkas ' + hasilDiag.nama + ' di folder data aplikasi.'
            : ' Berkas diagnostik gagal ditulis: ' + ((hasilDiag && hasilDiag.sebab) || 'sebab tidak tercatat') + '.';
          // PEMBEDA TERANTAR vs TERPANEN (1.0.15): catatan ini
          // hanya ditulis untuk jalur yang antarnya SUDAH
          // berhasil (fase panen hanya memproses lane.ok), jadi
          // bila sidik jari adalah sebab panennya gagal,
          // catatannya WAJIB berbunyi "pesan terantar, balasan
          // tidak terpanen (…)" — dibedakan jelas dari catatan
          // gagal antar "Pesan gagal diantar ke ..." di fase
          // antar, dan dari "belum menjawab" umum.
          const sebabSidikJari = !lane.fingerprint
            ? 'belum ada sidik jari percakapan'
            : (diagPanen.sidikJari === 'tidak ketemu di daftar pesan' ? 'sidik jari tidak ketemu' : '');
          const isiCatatan = sebabSidikJari === 'sidik jari tidak ketemu'
            ? m.name + ' — pesan terantar, balasan tidak terpanen (sidik jari tidak ketemu di daftar pesan yang terbuka).' + terbaca + jangkar + rujukanDiag + ' Ronde lanjut ke anggota lain; bila perlu, buka ruang akun ' + m.name + ' dan pastikan chat relay-nya yang terbuka.'
            : sebabSidikJari
              ? m.name + ' — pesan terantar, balasan tidak terpanen (belum ada sidik jari percakapan — sidik jari tertangkap otomatis saat chat relay-nya terbuka di ruang akunnya).' + terbaca + jangkar + rujukanDiag + ' Ronde lanjut ke anggota lain.'
              : m.name + ' belum menjawab — balasannya tidak terpanen dalam batas waktu.' + terbaca + jangkar + rujukanDiag + ' Ronde lanjut ke anggota lain; cek ruang akun ' + m.name + ' (login/kalibrasi) bila perlu.';
          addMessageToState({
            groupId: g.id, senderType: 'system', memberId: m.id, round, verified: false,
            body: isiCatatan
          });
          save();
          renderGroupFeed();
          setRelayStatus(m.name + ' belum menjawab sampai batas waktu — lanjut ke anggota berikutnya.');
        }
      }
    }));
    setRelayStatus('Selesai: ' + terjawab + ' dari ' + members.length + ' anggota menjawab. Semua balasan yang masuk sudah ada di feed grup.');
    // RONDE DISKUSI (1.0.3): hanya untuk broadcast (bukan @Nama satu
    // target) dan hanya bila minimal 2 balasan terkumpul. Tepat SATU
    // ronde per pesan pemilik — fungsi ini tidak memanggil dirinya
    // sendiri dan tidak dipicu oleh balasan anggota, jadi tidak ada
    // loop diskusi otomatis. Ronde berikutnya hanya dari pesan pemilik
    // berikutnya.
    // ROUTER vs DISKUSI (1.0.24; DESAIN-ROUTER-AGEN 1.6): di grup
    // yang routernya menyala, rantai @ MENGGANTIKAN ronde diskusi —
    // dua mekanisme antar otomatis yang hidup bersamaan akan saling
    // menumpuk pesan di akun anggota. Grup tanpa router memakai
    // cabang diskusi persis 1.0.22 di bawah ini.
    if (routerAktif(g)) {
      await jalankanRantaiRouter(g, allMembers, repliesByMember, round, text);
    } else if (members.length > 1 && terjawab >= 2) {
      await jalankanRondeDiskusi(g, members, repliesByMember, round);
    }

  } finally {
    liveRound = null;
    relayBusy = false;
    renderGroupFeed();
    renderGroupComposerState();
  }
}

/*
 * RONDE DISKUSI OTOMATIS (1.0.3) — tepat SATU ronde per pesan pemilik.
 * Tiap anggota sasaran menerima rangkuman balasan anggota LAIN dari ronde
 * utama (balasannya sendiri tidak ikut) dan diminta menanggapi: setuju /
 * tidak setuju / tambahan / koreksi. Tanggapan dipasang ke feed seperti
 * balasan biasa dengan label "tanggapan diskusi" dan status hidup per
 * anggota selama ronde berjalan. Anggota yang menjawab persis
 * "TANPA TANGGAPAN" — atau yang balasannya tidak terpanen dalam batas
 * waktu — dilewati tanpa dipaksa dan tanpa catatan memaksa di feed.
 * Fungsi ini TIDAK pernah memicu ronde lanjutan: tidak ada rekursi dan
 * tidak ada pemicu dari balasan anggota.
 */
async function jalankanRondeDiskusi(g, members, repliesByMember, round) {
  liveRound = { groupId: g.id, order: members.map((m) => m.id), statuses: {} };
  members.forEach((m) => { liveRound.statuses[m.id] = 'Menunggu giliran diskusi…'; });
  addMessageToState({
    groupId: g.id, senderType: 'system', memberId: null, round, verified: false,
    body: '💬 Ronde diskusi — tiap anggota menerima rangkuman balasan anggota lain dan diminta menanggapi (setuju / tidak setuju / tambahan / koreksi). Satu ronde saja, tidak berlanjut otomatis.'
  });
  save();
  renderGroupFeed();
  setRelayStatus('Ronde diskusi dimulai…');

  const ringkas = (t) => (t.length > 500 ? t.slice(0, 500) + '…' : t);

  for (const m of members) {
    const others = members.filter((x) => x.id !== m.id && repliesByMember[x.id]);
    if (!others.length) { setLiveStatus(m.id, null); continue; }
    const prompt =
      'Ronde diskusi grup (satu kali saja, tidak berlanjut): Pian baru saja bertanya di grup kami dan ini balasan teman-temanmu:\n\n' +
      others.map((x) => '- ' + x.name + ': ' + ringkas(repliesByMember[x.id])).join('\n') +
      '\n\nTanggapi singkat dari sudut pandang peranmu: setuju, tidak setuju, tambahan, atau koreksi — sebutkan nama teman yang kamu tanggapi. Kalau kamu tidak punya tanggapan, balas PERSIS: TANPA TANGGAPAN';
    try {
      setLiveStatus(m.id, 'Membaca balasan teman-temannya…');
      setRelayStatus('Ronde diskusi: menunggu tanggapan ' + m.name + '…');
      const wv = ensureWebview(m);
      const calib = calibOf(m.id);
      // Pemanasan + antar-ulang yang sama seperti ronde utama (1.0.4);
      // diskusi bersifat best-effort: webview yang tetap tidak siap
      // sesudah pemanasan dilewati tanpa catatan memaksa.
      setLiveStatus(m.id, 'Menyiapkan ' + m.name + '…');
      // Penyiapan sidik jari untuk panen diskusi (1.0.15):
      // sama seperti ronde utama — BUKAN gerbang. Gerbang
      // 1.0.14 di sini dulu melewati anggota yang sidik
      // jarinya belum ada; kini diskusi tetap best-effort
      // mengantar apa pun hasil penyiapannya, sidik jari
      // hanya menjaga panennya.
      const sjD = await Relay.sidikJariUntukPanen(wv, calib);
      if (sjD.fingerprint && calib && (!calib.fingerprint || calib.fingerprint.anchorText !== sjD.fingerprint.anchorText)) {
        calib.fingerprint = sjD.fingerprint;
        calib.anchorText = sjD.fingerprint.anchorText;
        delete calib.url;
        save();
      }
      const baseDiskusi = await Relay.readBaseline(wv, calib);
      const snapDiskusi = await Relay.snapshotRows(wv, calib);
      await Relay.sendWithRetry(wv, calib, prompt);
      setLiveStatus(m.id, m.name + ' sedang menanggapi diskusi…');
      const diagDiskusi = {};
      const reply = await Relay.waitReply(wv, calib, { baseline: baseDiskusi.text, baselineNodeKey: baseDiskusi.nodeKey, timeout: 90000, sentText: prompt, beforeRows: snapDiskusi.rows, beforeMeta: snapDiskusi.meta, diag: diagDiskusi, fingerprint: sjD.fingerprint || null });
      if (!reply) {
        // Diskusi tetap tanpa catatan memaksa di feed (aturan
        // 1.0.3), tapi timeout-nya kini meninggalkan berkas
        // diagnostik seperti ronde utama (kamera 1.0.8).
        await tulisDiagPanen(m, { grup: g.name, sentText: prompt, beforeRows: snapDiskusi.rows, beforeMeta: snapDiskusi.meta, diag: diagDiskusi });
      }
      setLiveStatus(m.id, null);
      if (reply && !/^\s*TANPA TANGGAPAN/i.test(reply)) {
        addMessageToState({ groupId: g.id, senderType: 'member', memberId: m.id, body: reply, round, verified: true, discussion: true });
        personalSeen[m.id] = reply; // sinkronkan baseline pengawas personal
        bunyiNotif(); // (1.0.5) tanggapan diskusi masuk feed -> bunyi notifikasi
        save();
        renderGroupFeed();
        setRelayStatus('Tanggapan diskusi ' + m.name + ' masuk ✓');
      }
    } catch (err) {
      setLiveStatus(m.id, null); // diskusi: lewati tanpa memaksa
    }
  }
  liveRound = null;
  renderGroupFeed();
  setRelayStatus('Ronde diskusi selesai. Lanjut menunggu pesan Pian berikutnya.');
}

/*
 * ================= ROUTER AGEN-KE-AGEN (1.0.24) =================
 * Implementasi DESAIN-ROUTER-AGEN.md di atas relay yang sudah
 * terbukti: router TIDAK punya jalur antar/panen sendiri — ia
 * menunggangi Relay.sendWithRetry + Relay.waitReply persis
 * seperti ronde diskusi (penyiapan sidik jari untuk panen,
 * baseline, snapshot sebelum kirim), hanya saja isi antarnya
 * adalah balasan anggota lain yang diberi label pengirim +
 * ekor konteks rantai, dan pemicunya pindai @ pada balasan
 * terpanen, bukan jadwal tetap.
 *
 * Satu rantai lahir dari satu pesan pemicu Bos: semua balasan
 * ronde utama yang men-@ anggota lain jadi benihnya. Rantai
 * berjalan di dalam ronde yang sama (relayBusy tetap terkunci,
 * persis ronde diskusi) dan diproses antrean melebar (BFS):
 * satu antar menunggu panennya selesai sebelum antar
 * berikutnya ke akun mana pun — aturan keras desain 5 (satu
 * antar belum terpanen = tidak ada antar kedua ke akun yang
 * sama) terpenuhi secara struktural.
 *
 * Saklarnya per grup (g.routerOn, bawaan MATI — grup lama tanpa
 * bidang ini terbaca mati) dan Manohara simetris secara mekanik:
 * balasannya dipindai dan diantar dengan aturan yang sama
 * persis; yang istimewa hanya perannya (Leader), dan itu hidup
 * di isi pesan, bukan di kode ini.
 */
let rantaiAktif = null; // { groupId, chain } | null

function routerAktif(g) {
  return !!(g && g.routerOn === true);
}

function tungguMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function catatSistemGrup(g, round, body) {
  addMessageToState({ groupId: g.id, senderType: 'system', memberId: null, round, verified: false, body });
  save();
  if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
}

function batalkanRantaiAktif(sebab) {
  if (!rantaiAktif) return false;
  routerBatalkan(rantaiAktif.chain, sebab);
  if (rantaiAktif.chain._picuBatal) rantaiAktif.chain._picuBatal();
  return true;
}

function renderRouterToggle() {
  const btn = $('#btn-router');
  if (btn && currentGroupId != null) {
    const g = groupById(currentGroupId);
    btn.textContent = routerAktif(g) ? 'Router: Nyala' : 'Router: Mati';
  }
  const stop = $('#btn-stop-rantai');
  if (stop) {
    stop.classList.toggle('hidden', !(rantaiAktif && currentGroupId != null && rantaiAktif.groupId === currentGroupId));
  }
}

/*
 * Satu antar rantai ke satu anggota: pola antar+panen ronde
 * diskusi persis (sidik jari disiapkan untuk panen — bukan
 * gerbang; baseline + snapshot sebelum kirim; antar terverifikasi;
 * panen 90 detik). Panennya DIPACU dengan janji batal rantai:
 * tombol ⏹ / pesan Bos membatalkan menunggu ini seketika dan
 * hasilnya dibuang (rantai sudah ditutup; balasan yang tetap
 * tiba sesudahnya tidak dirouting).
 */
async function antarRantaiKeAnggota(g, m, teksAntar, chain) {
  const wv = ensureWebview(m);
  const calib = calibOf(m.id);
  setLiveStatus(m.id, 'Menyiapkan ' + m.name + '…');
  const sj = await Relay.sidikJariUntukPanen(wv, calib);
  if (sj.fingerprint && calib && (!calib.fingerprint || calib.fingerprint.anchorText !== sj.fingerprint.anchorText)) {
    calib.fingerprint = sj.fingerprint;
    calib.anchorText = sj.fingerprint.anchorText;
    delete calib.url;
    save();
  }
  const base = await Relay.readBaseline(wv, calib);
  const snap = await Relay.snapshotRows(wv, calib);
  await Relay.sendWithRetry(wv, calib, teksAntar);
  setLiveStatus(m.id, m.name + ' sedang menjawab (rantai)…');
  const diagR = {};
  const balasan = await Promise.race([
    Relay.waitReply(wv, calib, { baseline: base.text, baselineNodeKey: base.nodeKey, timeout: 90000, sentText: teksAntar, beforeRows: snap.rows, beforeMeta: snap.meta, diag: diagR, fingerprint: sj.fingerprint || null }),
    chain._janjiBatal
  ]);
  setLiveStatus(m.id, null);
  if (balasan) personalSeen[m.id] = balasan; // sinkronkan pengawas personal, sama seperti ronde utama/diskusi
  return balasan || null;
}

async function jalankanRantaiRouter(g, grupMembers, repliesByMember, round, teksPemicu) {
  // Benih: balasan ronde utama yang men-@ anggota LAIN. Balasan
  // tanpa @ = pesan lantai terbuka (desain 1.2): cukup tampil di
  // feed, tidak melahirkan rantai. Pindai berjalan melawan
  // SELURUH anggota grup (grupMembers), bukan hanya sasaran
  // ronde ini: pola mulai desain 1.5 adalah Bos men-@ Manohara
  // saja, lalu balasan Manohara yang men-@ anggota lainlah yang
  // melahirkan rantai — target rantai tidak boleh dibatasi
  // sasaran pesan pemicu.
  const benih = [];
  grupMembers.forEach((m) => {
    const teks = repliesByMember[m.id];
    if (!teks) return;
    const targets = routerScanMentions(teks, grupMembers, m.id);
    if (targets.length) benih.push({ dari: m, teks, targets, kedalaman: 1 });
  });
  if (!benih.length) return; // tidak ada @ -> tidak ada rantai, tidak ada catatan

  const judul = String(teksPemicu || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'diskusi grup';
  const chain = routerBuatRantai(judul, Date.now());
  chain._janjiBatal = new Promise((resolve) => { chain._picuBatal = () => resolve(null); });
  rantaiAktif = { groupId: g.id, chain };
  renderRouterToggle();
  liveRound = { groupId: g.id, order: grupMembers.map((m) => m.id), statuses: {} };
  // Jejak awal untuk deteksi pengulangan: pesan pemicu + balasan
  // benih adalah pesan-pesan rantai pertama.
  routerNilaiBalasan(chain, null, String(teksPemicu || ''));
  benih.forEach((b) => {
    routerNilaiBalasan(chain, b.dari.id, b.teks);
    routerTandaiDiroute(chain, b.dari.id, b.teks);
  });
  catatSistemGrup(g, round, '🔀 Router: rantai "' + judul + '" mulai — balasan ber-@ diteruskan antar anggota berlabel pengirim (pengaman: maks ' + ROUTER_HOP_MAKS + ' lompatan / ' + ROUTER_ANTAR_MAKS + ' antar / 15 menit; ⏹ Hentikan rantai bisa memotong kapan saja).');
  setRelayStatus('Router: rantai "' + judul + '" berjalan…');

  const antrean = benih.slice();
  let sebabTutup = 'selesai';
  try {
    while (antrean.length) {
      if (chain.batal) { sebabTutup = chain.sebabBatal === 'bos' ? 'bos' : 'stop'; break; }
      const item = antrean.shift();
      const rencana = routerRencanaAntar(chain, item.kedalaman, item.targets.length, Date.now());
      if (!rencana.boleh) { sebabTutup = rencana.sebab; break; }
      chain.hop = Math.max(chain.hop, item.kedalaman);
      const targets = item.targets.slice(0, rencana.kuota);
      catatSistemGrup(g, round, '🔀 Router: balasan ' + item.dari.name + ' diteruskan ke ' + targets.map((t) => t.name).join(', ') + ' (lompatan ' + item.kedalaman + ' dari ' + ROUTER_HOP_MAKS + ').');
      let tutupPaksa = '';
      for (const target of targets) {
        if (chain.batal) { tutupPaksa = chain.sebabBatal === 'bos' ? 'bos' : 'stop'; break; }
        if (Date.now() - chain.lahirPada > ROUTER_UMUR_MAKS_MS) { tutupPaksa = 'umur'; break; }
        // Jeda antar antar (pengaman desain 5): >= 1,5 detik antar
        // dua antar global, >= 4 detik antar dua antar ke akun yang
        // sama — ritme manusiawi di akun teman + halaman tujuan
        // sempat stabil. Jeda pertama rantai bebas (belum ada antar).
        if (chain.antarTerakhirPada) {
          const jeda = Math.max(
            1500 - (Date.now() - chain.antarTerakhirPada),
            4000 - (Date.now() - (chain.antarKeAkun[target.id] || 0)),
            0
          );
          if (jeda > 0) await Promise.race([tungguMs(jeda), chain._janjiBatal]);
          if (chain.batal) { tutupPaksa = chain.sebabBatal === 'bos' ? 'bos' : 'stop'; break; }
        }
        const teksAntar = routerLabelPesan(g.name, item.dari.name, item.teks) + '\n\n' + routerEkorRantai(judul, item.kedalaman);
        const pingpong = routerCatatAntar(chain, item.dari.id, target.id, Date.now());
        let balasan = null;
        try {
          balasan = await antarRantaiKeAnggota(g, target, teksAntar, chain);
        } catch (err) {
          setLiveStatus(target.id, null);
          balasan = null; // antar/panen cabang ini gagal: cabang selesai tanpa memaksa (best-effort, seperti diskusi)
        }
        if (chain.batal) { tutupPaksa = chain.sebabBatal === 'bos' ? 'bos' : 'stop'; break; }
        if (pingpong) { tutupPaksa = 'ping-pong'; break; }
        if (!balasan) continue; // tidak terpanen / voice note (desain 10: voice note tidak dirouting) -> cabang ini selesai
        addMessageToState({ groupId: g.id, senderType: 'member', memberId: target.id, body: balasan, round, verified: true, rantai: true });
        bunyiNotif(); // balasan rantai masuk feed -> bunyi notifikasi, sama seperti balasan lain
        save();
        renderGroupFeed();
        setRelayStatus('Balasan rantai ' + target.name + ' masuk ✓');
        if (routerNilaiBalasan(chain, target.id, balasan)) { tutupPaksa = 'pengulangan'; break; }
        if (routerSudahDiroute(chain, target.id, balasan)) continue; // idempoten (desain 1.4): pesan yang sama tidak pernah diantar dua kali
        routerTandaiDiroute(chain, target.id, balasan);
        const targetsLanjut = routerScanMentions(balasan, grupMembers, target.id);
        if (targetsLanjut.length) {
          antrean.push({ dari: target, teks: balasan, targets: targetsLanjut, kedalaman: item.kedalaman + 1 });
        }
      }
      if (tutupPaksa) { sebabTutup = tutupPaksa; break; }
      // Fan-out terpotong kuota antar total: rantai ditutup
      // dengan sebab itu sesudah target yang sempat diantar.
      if (rencana.kuota < item.targets.length) { sebabTutup = 'antar-total'; break; }
    }
  } finally {
    rantaiAktif = null;
    liveRound = null;
    renderRouterToggle();
    renderGroupFeed();
  }
  // Setiap penutupan rantai meninggalkan catatan sebabnya di
  // feed (desain 2) — tidak ada rantai yang berhenti diam-diam.
  catatSistemGrup(g, round, routerCatatanTutup(sebabTutup, chain));
  setRelayStatus('Rantai router selesai. Lanjut menunggu pesan Pian berikutnya.');
}

/*
 * ================= MODE HUB (1.0.25) =================
 * Perintah pemilik (2026-12-04 19:28–19:29): "sambungin
 * aplikasi ke hub ... biar aku bisa pantau langsung dari
 * aplikasi grup" + "aku bisa kirim pesan di grup tanpa harus
 * menunggu jawaban biar enak". Grup yang saklar Hub-nya
 * menyala (g.hubMode === true, bawaan MATI) menjadi jendela
 * hub tim yang sudah live (Cloudflare Worker + Supabase):
 *
 * - FEED membaca hub: riwayat penuh dimuat saat grup dibuka,
 *   lalu polling GET /messages?channel=<slug>&since=<id
 *   terakhir> tiap ±5 detik selama grup itu terbuka. Pesan
 *   tampil dengan nama tampil + avatar anggota dari data akun
 *   aplikasi (slug hub dicocokkan ke akun; pesan pemilik
 *   tampil sebagai Pian).
 * - KIRIM = POST /messages sebagai pian, NON-BLOCKING:
 *   composer dibersihkan seketika, pesan tampil optimistis,
 *   konfirmasi server menggantikannya; composer TIDAK PERNAH
 *   terkunci menunggu jawaban (relayBusy tidak disentuh).
 * - RELAY MATI di grup ini: antar/panen/ronde diskusi/router
 *   tidak berjalan — kirimGrup bercabang ke sini sebelum
 *   menyentuh mesin relay, dan renderGroupFeed bercabang ke
 *   renderHubFeed. Grup tanpa Mode hub: persis 1.0.24.
 *
 * Token Pian dibaca dari state.settings.hubToken (diisi
 * pemilik sendiri sekali lewat Pengaturan; TIDAK ada token
 * apa pun di kode ini). Pesan hub TIDAK disalin ke
 * state.messages lokal — hub adalah sumber kebenarannya;
 * salinan lokal hanya hidup di hubFeeds selama aplikasi jalan.
 */
const hubFeeds = {}; // groupId -> { lastId, messages: [], sementara: [], galat: '' }

function hubModeAktif(g) {
  return !!(g && g.hubMode === true);
}

function hubSiap() {
  return !!(state && state.settings && state.settings.hubUrl && state.settings.hubToken);
}

function hubFeedGrup(groupId) {
  if (!hubFeeds[groupId]) hubFeeds[groupId] = { lastId: 0, messages: [], sementara: [], galat: '', reactions: {} };
  return hubFeeds[groupId];
}

async function hubMinta(path, options) {
  const base = String(state.settings.hubUrl || '').replace(/\/+$/, '');
  const res = await fetch(base + path, Object.assign({}, options || {}, {
    headers: Object.assign(
      { Authorization: 'Bearer ' + state.settings.hubToken },
      (options && options.headers) || {}
    )
  }));
  let data = null;
  try { data = await res.json(); } catch (e) { /* badan bukan JSON: data tetap null */ }
  if (!res.ok) throw new Error((data && data.error) || ('hub menjawab HTTP ' + res.status));
  return data;
}

const HUB_PROBE_MAKS = 8; // probe since naik maks sebelum menyerah ke galat asli
const HUB_SEMPIT_MAKS = 4; // putaran penyempitan biner ekor

async function hubAmbilSejak(slugChannel, since) {
  const data = await hubMinta(hubPathMessages(slugChannel, since));
  return (data && data.messages) || [];
}

/*
 * MUAT RIWAYAT AWAL (1.0.26, amendemen 3 — temuan lapangan:
 * GET transkrip TANPA `since` membalas 500 "Too many
 * subrequests" begitu channel berisi ±50+ pesan, karena
 * handler hub mengambil mention per pesan; kode hub TIDAK
 * diubah, obatnya di sisi aplikasi). Urutannya:
 * 1. Coba ambil penuh since=0 — channel di bawah batas
 *    hub lolos persis seperti 1.0.25.
 * 2. Bila error: FALLBACK paging ekor — probe `since` naik
 *    eksponensial (16, 32, 64, …) sampai satu jendela cukup
 *    kecil untuk lolos batas hub, lalu persempit biner di
 *    antara probe gagal terakhir dan yang lolos supaya
 *    ekor yang terpulihkan sebesar mungkin (tiap hasil
 *    digabung hubGabungPesan oleh pemanggil). Hasilnya
 *    ditandai terpotong=true: feed menampilkan catatan
 *    jujur bahwa yang tampil adalah pesan-pesan terakhir.
 *    Semua probe gagal -> galat asli dilempar (pemanggil
 *    menampilkannya sebagai galat hub seperti biasa).
 * Polling sesudah muat awal tidak terpengaruh: jendelanya
 * kecil secara alami (hanya pesan baru), tetap since biasa.
 */
async function hubMuatRiwayatAwal(g) {
  const slug = hubSlugChannel(g.name);
  try {
    const pesan = await hubAmbilSejak(slug, 0);
    // Tepat 200 = jendela server jenuh: mungkin masih ada
    // pesan sesudahnya — polling berikutnya mengambilnya
    // sebagai lanjutan; tandai terpotong dengan jujur.
    return { pesan, terpotong: pesan.length >= 200 };
  } catch (e) {
    let gagal = 0;
    let lolos = -1;
    let pesanLolos = null;
    let since = hubSinceProbeBerikut(0);
    for (let i = 0; i < HUB_PROBE_MAKS && lolos < 0; i++) {
      try {
        pesanLolos = await hubAmbilSejak(slug, since);
        lolos = since;
      } catch (e2) {
        gagal = since;
        since = hubSinceProbeBerikut(since);
      }
    }
    if (lolos < 0) throw e;
    for (let i = 0; i < HUB_SEMPIT_MAKS && !hubProbeSempitSelesai(gagal, lolos); i++) {
      const tengah = hubSinceSempit(gagal, lolos);
      try {
        pesanLolos = await hubAmbilSejak(slug, tengah);
        lolos = tengah;
      } catch (e3) {
        gagal = tengah;
      }
    }
    return { pesan: pesanLolos, terpotong: true };
  }
}

/* Satu putaran sinkron untuk satu grup: ambil pesan sesudah
 * lastId (sinkron pertama lastId=0 = riwayat penuh), gabung
 * tanpa dobel, dan gambar ulang bila grup itu sedang terbuka. */
async function hubSinkronGrup(g) {
  const feed = hubFeedGrup(g.id);
  const lastIdSebelum = feed.lastId;
  let masuk;
  if (lastIdSebelum === 0 && !feed.messages.length) {
    // Muat riwayat awal: ambil penuh, fallback paging ekor
    // bila channel sudah melewati batas ±50 pesan hub.
    const awal = await hubMuatRiwayatAwal(g);
    masuk = awal.pesan;
    if (awal.terpotong) feed.riwayatTerpotong = true;
  } else {
    const data = await hubMinta(hubPathMessages(hubSlugChannel(g.name), feed.lastId));
    masuk = (data && data.messages) || [];
  }
  const gabung = hubGabungPesan(feed.messages, masuk);
  const adaBaru = gabung.pesan.length !== feed.messages.length;
  feed.messages = gabung.pesan;
  feed.lastId = gabung.lastId;
  feed.galat = '';
  // REAKSI (1.0.30): satu GET gabungan per sinkron untuk
  // seluruh channel (bukan per pesan). Hub yang belum
  // di-upgrade membalas 404 di rute ini — ditelan diam-diam:
  // feed pesan tetap jalan persis seperti 1.0.29, chip
  // reaksi hanya tidak tampil.
  try {
    const rdata = await hubMinta('/reactions?channel=' + encodeURIComponent(hubSlugChannel(g.name)));
    feed.reactions = hubGabungReaksi((rdata && rdata.reactions) || []);
  } catch (e) { /* reaksi garnish: kegagalannya tidak menyentuh feed */ }
  if (adaBaru && gabung.pesan.length && gabung.pesan[gabung.pesan.length - 1].sender !== 'pian') bunyiNotif();
  // BEL OTOMATIS (1.0.26): pesan yang baru tiba pada sinkron
  // ini diproses bel — sinkron tambahan (lastIdSebelum > 0)
  // membunyikan bel; muat awal sesi (lastIdSebelum = 0,
  // riwayat penuh) hanya menandai id sebagai sudah diproses.
  const pesanBaru = gabung.pesan.filter((m) => m.id > lastIdSebelum);
  if (pesanBaru.length) hubProsesBel(g, pesanBaru, lastIdSebelum > 0);
  if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
  return feed;
}

/* Polling ±5 detik: hanya grup yang SEDANG TERBUKA yang
 * disinkronkan (grup hub lain menyusul saat dibuka). */
async function hubPollTick() {
  // Segarkan cache roster hub (1.0.31): hubAmbilRoster punya
  // cache ±30 detik sendiri, jadi panggilan tiap tick ini
  // murah; jalur sinkron grup di bawah TIDAK berubah.
  if (state) hubAmbilRoster().catch(() => { /* roster hanya pelengkap */ });
  if (!state || currentView !== 'grup' || currentGroupId == null) return;
  const g = groupById(currentGroupId);
  if (!g || !hubModeAktif(g) || !hubSiap()) return;
  try {
    await hubSinkronGrup(g);
  } catch (e) {
    hubFeedGrup(g.id).galat = e.message;
    if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
  }
  // BEL OTOMATIS (1.0.26): antrean bel yang tertahan
  // relayBusy dicoba lagi pada putaran polling ini.
  hubBelPompa().catch(() => { /* pompa tidak pernah melempar keluar */ });
}

/*
 * KIRIM HUB — non-blocking secara struktural: fungsi ini
 * membersihkan composer dan memasang pesan optimistis LALU
 * melepaskan POST-nya; tidak ada await yang menahan composer
 * (pemanggil kirimGrup tidak meng-await fungsi ini), tidak ada
 * relayBusy, tidak ada menunggu balasan siapa pun. POST gagal
 * -> pesan optimistis ditandai GAGAL di feed (tidak hilang
 * diam-diam) dan status di atas composer menyebut sebabnya.
 */
function kirimGrupHub(g, text, att, balas) {
  const input = $('#composer-input');
  // BERBAGI FILE (1.0.29): lampiran di atas 30 MB ditolak di
  // sini juga (penjaga kedua sesudah staging) — composer
  // TIDAK dibersihkan supaya pemilik bisa melepas lampiran
  // dan mencoba lagi.
  if (att && hubLampiranDitolak(att.size)) {
    setRelayStatus('Lampiran ditolak: ukuran ' + hubUkuranTampil(att.size) + ' melebihi batas 30 MB untuk Mode Hub. Lepas lampiran (tombol ✕) atau pilih file yang lebih kecil.');
    return;
  }
  if (!text && !att) return;
  input.value = '';
  closeMentionPopup();
  stagedAttachment = null;
  renderLampiranChip();
  // BALAS-KUTIP (1.0.30): kutipan yang sedang terpasang ikut
  // terkirim sebagai reply_to; bar kutipan dibersihkan di
  // sini (titik yang sama dengan lampiran) — penolakan
  // ukuran di atas mempertahankan keduanya.
  const kutipan = (balas && balas.groupId === g.id) ? balas : null;
  if (kutipanComposer && kutipanComposer.groupId === g.id) {
    kutipanComposer = null;
    renderKutipanBar();
  }
  const feed = hubFeedGrup(g.id);
  const temp = { id: -Date.now(), sender: 'pian', senderName: state.owner.name, body: text, createdAt: new Date().toISOString(), _status: 'mengirim' };
  // Pratinjau optimistis memakai data URL lokal; begitu POST
  // server terkonfirmasi, pesan server (tautan hub) yang tampil.
  if (att) temp.attachment = { url: att.dataUrl, name: att.name, mime: att.mime, size: att.size || 0 };
  // Kutipan optimistis: strip dirender dari potret pesan
  // asal yang disimpan saat menu Balas dipilih.
  if (kutipan) {
    temp.replyTo = kutipan.id;
    temp._asal = { id: kutipan.id, sender: kutipan.sender, body: kutipan.body, attachment: kutipan.attachment || null };
  }
  feed.sementara.push(temp);
  feed.paksaBawah = true; // kiriman sendiri selalu melompat ke bawah (1.0.26)
  if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
  (async () => {
    let attachment = null;
    if (att) {
      // Unggah file BENERAN ke hub: POST /files membalas
      // tautan publiknya; pesan lalu membawa tautan itu.
      const berkas = hubBerkasDariDataUrl(att);
      if (!berkas) throw new Error('lampiran tidak terbaca sebagai data base64');
      const naik = await hubMinta('/files', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(berkas)
      });
      attachment = { url: naik.url, name: naik.name, mime: naik.mime, size: naik.size };
    }
    const kiriman = { channel: hubSlugChannel(g.name), body: text, attachment };
    if (kutipan) kiriman.reply_to = kutipan.id;
    const data = await hubMinta('/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(kiriman)
    });
    feed.sementara = feed.sementara.filter((t) => t !== temp);
    if (data && data.message) {
      const gabung = hubGabungPesan(feed.messages, [data.message]);
      feed.messages = gabung.pesan;
      feed.lastId = gabung.lastId;
    }
    feed.galat = '';
    if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
    // ANTAR-BANGUN (amendemen 1.0.25): bangunkan anggota lewat
    // chat terkuncinya supaya ia membaca + membalas di hub.
    // Kini berjalan SESUDAH POST terkonfirmasi (dan sesudah
    // unggah, supaya teks bangun membawa tautan file-nya —
    // hubTeksLampiran). Berjalan sendiri: composer tidak
    // pernah menunggunya.
    const isiBel = text + hubTeksLampiran(attachment);
    // BALAS-KUTIP (1.0.30): penulis pesan asal ikut
    // dibangunkan (hubSasaranBangun parameter ketiga).
    const penulisAsal = kutipan ? hubCariAnggota(kutipan.sender, state.members) : null;
    hubBangunkan(g, isiBel, penulisAsal);
  })().catch((e) => {
    temp._status = 'gagal';
    temp._galat = e.message;
    setRelayStatus('Pesan hub gagal terkirim: ' + e.message + ' — pesan ditandai GAGAL di feed; periksa alamat hub/token di Pengaturan.');
    if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
  });
}

/*
 * ANTAR-BANGUN (1.0.25, amendemen pemilik) — hub menyimpan
 * konteks + catatan bersama, tapi anggota tidak membuka hub
 * sendiri tanpa dibangunkan. Maka tiap kirim di grup Mode Hub
 * JUGA mengantar pesan penunjuk singkat (hubPesanBangun) ke
 * chat terkunci (Relay Grup) tiap anggota grup, lewat jalur
 * antar relay yang SUDAH ADA dan terbukti — pola antar router
 * 1.0.24 (penyiapan sidik jari untuk panen + Relay.
 * sendWithRetry), relay.js tidak berubah sama sekali.
 *
 * Aturan kerasnya:
 * - BEST-EFFORT per anggota: gagal di satu anggota tidak
 *   menggagalkan POST hub (POST-nya sudah jalan lebih dulu)
 *   dan tidak menyentuh composer.
 * - TANPA PANEN: antar ini kirim-saja — tidak ada waitReply,
 *   tidak ada ronde diskusi/router; feed grup tetap 100%
 *   dari hub.
 * - Anggota yang relay-nya belum dikonfigurasi atau chat-nya
 *   belum terkunci (tidak ada sidik jari tersimpan) DILEWATI
 *   diam-diam — feed hub tetap jalan untuknya.
 * - Selagi ronde relay grup lain berjalan (relayBusy),
 *   antar-bangun ditahan: webview anggota tidak boleh direbut
 *   di tengah ronde.
 */
async function hubAntarBangun(m, teksBangun) {
  const wv = ensureWebview(m);
  const calib = calibOf(m.id);
  await Relay.sidikJariUntukPanen(wv, calib);
  await Relay.sendWithRetry(wv, calib, teksBangun);
}

function hubBangunkan(g, isiPesanTerkirim, penulisAsal) {
  if (relayBusy) return;
  const anggotaGrup = g.memberIds.map(memberById).filter(Boolean);
  // Konfirmasi kosong (1.0.27): kiriman pemilik yang isinya
  // hanya "Siap @luna" dkk. juga tidak membangunkan siapa
  // pun — anti-loop konfirmasi berlaku dua arah.
  if (hubKonfirmasiKosong(isiPesanTerkirim, anggotaGrup)) return;
  const teks = hubPesanBangun(isiPesanTerkirim, hubSlugChannel(g.name));
  // Aturan @ (amendemen 2, 1.0.26): pesan Pian ber-mention
  // hanya membangunkan yang disebut; tanpa mention semua.
  // Balas-kutip (1.0.30): penulis asal ikut dibangunkan.
  hubSasaranBangun(isiPesanTerkirim, anggotaGrup, penulisAsal || null).forEach((m) => {
    if (!isCalibrated(m.id)) return; // relay belum dikonfigurasi: lewati diam-diam
    if (!sidikJariCalib(calibOf(m.id))) return; // chat belum terkunci: lewati diam-diam
    hubAntarBangun(m, teks).catch(() => { /* best-effort: kegagalan satu anggota tidak berbunyi */ });
  });
}

/*
 * ================= BEL OTOMATIS (1.0.26) =================
 * Perintah pemilik (2026-12-04 19:57–19:58): "Pas di @ di
 * grup mereka langsung nyaut" — bel pintu harus bunyi juga
 * buat omongan ANGGOTA, bukan cuma kiriman pemilik. Maka:
 * polling hub grup Mode Hub yang sedang terbuka kini juga
 * memindai pesan anggota yang BARU tiba; yang me-mention
 * (@slug) anggota lain memicu BEL ke chat terkunci anggota
 * yang disebut — isi belnya pola antar-bangun yang sama,
 * labelnya nama pengirim anggota itu (hubPesanBel), diantar
 * lewat jalur yang sama persis (hubAntarBangun: penyiapan
 * sidik jari + Relay.sendWithRetry, best-effort, TANPA
 * panen). Rantai lalu jalan sendiri: Luna menulis + @mika
 * -> Mika kebangun, balas di hub + @luna balik -> Luna
 * kebangun lagi.
 *
 * Pengamannya:
 * - ANTI-LOOP struktural: bel TIDAK PERNAH ditulis ke hub
 *   oleh aplikasi (sama seperti antar-bangun) — bel hanya
 *   hidup di chat relay anggota; yang memicu bel berikutnya
 *   hanyalah tulisan anggota sendiri di hub.
 * - IDEMPOTEN persisten: id pesan yang sudah diproses
 *   dicatat di g.hubBelIds (objek grup di file data, lewat
 *   save()) — satu pesan tidak pernah membel dua kali,
 *   juga sesudah aplikasi ditutup-dibuka.
 * - MUAT AWAL TANPA BEL: sinkron pertama sesi (lastId 0 =
 *   riwayat penuh channel) hanya MENANDAI semua id sebagai
 *   sudah diproses — bel hanya untuk pesan yang benar-benar
 *   baru datang selagi grup itu dipoll. Pesan yang tiba
 *   selagi aplikasi tertutup / grup tidak dibuka tidak
 *   dibel menyusul (batas jujur, tertulis di README).
 * - ANTRE + JEDA: bel masuk antrean dan diantar satu-satu
 *   oleh hubBelPompa dengan jeda global 1,5 dtk + jeda per
 *   akun 4 dtk (angka jeda antar rantai yang sudah
 *   terbukti). Selagi relayBusy (ronde relay grup lain
 *   berjalan) pompa BERHENTI dan antrean menunggu — dicoba
 *   lagi pada putaran polling berikutnya; tidak ada
 *   webview yang direbut di tengah ronde.
 * - Anggota belum terkalibrasi / chat belum terkunci
 *   dilewati diam-diam, persis antar-bangun 1.0.25.
 */
const hubBelAntrean = []; // { m, teks } — bel yang menunggu diantar
const hubBelAntarTerakhir = { global: 0, perAkun: {} };
let hubBelJalan = false;

async function hubBelPompa() {
  if (hubBelJalan) return;
  hubBelJalan = true;
  try {
    while (hubBelAntrean.length) {
      if (relayBusy) break; // antre: putaran polling berikutnya mencoba lagi
      const item = hubBelAntrean[0];
      const jeda = Math.max(
        HUB_BEL_JEDA_GLOBAL_MS - (Date.now() - hubBelAntarTerakhir.global),
        HUB_BEL_JEDA_AKUN_MS - (Date.now() - (hubBelAntarTerakhir.perAkun[item.m.id] || 0)),
        0
      );
      if (jeda > 0) await tungguMs(jeda);
      if (relayBusy) break;
      hubBelAntrean.shift();
      hubBelAntarTerakhir.global = Date.now();
      hubBelAntarTerakhir.perAkun[item.m.id] = Date.now();
      await hubAntarBangun(item.m, item.teks).catch(() => { /* best-effort: kegagalan satu anggota tidak berbunyi */ });
    }
  } finally {
    hubBelJalan = false;
  }
}

/* Proses sekelompok pesan yang baru tiba dari satu sinkron:
 * tandai semua id-nya di g.hubBelIds (persisten), dan bila
 * bunyikan=true (sinkron tambahan, bukan muat awal) antrekan
 * bel untuk sasaran deteksi hubDeteksiBel yang lolos syarat
 * relay (anggota grup ini + terkalibrasi + chat terkunci). */
function hubProsesBel(g, pesanBaru, bunyikan) {
  if (!pesanBaru || !pesanBaru.length) return;
  if (!Array.isArray(g.hubBelIds)) g.hubBelIds = [];
  const slugChannel = hubSlugChannel(g.name);
  let berubah = false;
  for (const msg of pesanBaru) {
    // BALAS-KUTIP (1.0.30): pesan asal dicari di feed grup
    // ini (sudah tergabung) supaya balasan ke pesan anggota
    // ikut membel penulis asalnya lewat hubDeteksiBel.
    const asal = msg && msg.replyTo
      ? hubCariPesan(hubFeedGrup(g.id).messages, msg.replyTo) || hubCariPesan(pesanBaru, msg.replyTo)
      : null;
    const target = bunyikan ? hubDeteksiBel(msg, state.members, g.hubBelIds, asal) : [];
    if (msg && typeof msg.id === 'number' && msg.id > 0 && g.hubBelIds.indexOf(msg.id) < 0) {
      g.hubBelIds.push(msg.id);
      berubah = true;
    }
    if (!target.length) continue;
    // Pesan ber-lampiran (1.0.29): teks bel menyertakan
    // tautan file-nya — anggota membukanya dari chat relay.
    const teks = hubPesanBel(hubNamaTampil(msg, state.members, state.owner.name), msg.body + hubTeksLampiran(msg.attachment), slugChannel);
    for (const m of target) {
      if (g.memberIds.indexOf(m.id) < 0) continue; // hanya anggota grup ini
      if (!isCalibrated(m.id)) continue; // relay belum dikonfigurasi: lewati diam-diam
      if (!sidikJariCalib(calibOf(m.id))) continue; // chat belum terkunci: lewati diam-diam
      hubBelAntrean.push({ m, teks });
    }
  }
  if (berubah) {
    if (g.hubBelIds.length > 300) g.hubBelIds = g.hubBelIds.slice(-300);
    save();
  }
  if (hubBelAntrean.length) hubBelPompa().catch(() => { /* pompa tidak pernah melempar keluar */ });
}

/* Pil "Pesan baru ↓" (1.0.26): hanya hidup di Mode Hub —
 * render relay tidak pernah menampilkannya, dan render
 * relay menyembunyikannya + mengosongkan pelacak render
 * hub supaya metrik scroll grup lain tidak terbawa. */
let hubFeedTerenderId = null; // groupId yang terakhir dirender renderHubFeed

function hubTampilkanPilBaru() {
  const pil = $('#btn-pesan-baru');
  if (pil) pil.classList.remove('hidden');
}

function hubSembunyikanPilBaru() {
  const pil = $('#btn-pesan-baru');
  if (pil) pil.classList.add('hidden');
}

function renderHubFeed(g) {
  const feedEl = $('#grup-feed');
  const feed = hubFeedGrup(g.id);
  // SCROLL (1.0.26): metrik scroll diukur SEBELUM isi feed
  // diganti — sesudah render, hubKeputusanScroll yang
  // menentukan ikut-ke-bawah vs tahan-posisi. Grup berganti
  // (atau render hub pertama sesi ini) selalu ke bawah;
  // kiriman user sendiri menandai feed.paksaBawah.
  const grupSama = hubFeedTerenderId === g.id;
  const sebelum = grupSama
    ? { scrollTop: feedEl.scrollTop, scrollHeight: feedEl.scrollHeight, clientHeight: feedEl.clientHeight }
    : null;
  const paksa = !grupSama || feed.paksaBawah === true;
  feed.paksaBawah = false;
  feedEl.innerHTML = '';
  const kartuSistem = (teks) => {
    const card = document.createElement('div');
    card.className = 'msg-card system';
    card.innerHTML = '<div>' + esc(teks) + '</div>';
    feedEl.appendChild(card);
  };
  if (!hubSiap()) {
    kartuSistem('🌐 Mode Hub menyala di grup ini, tapi alamat hub / token Pian belum diisi. Buka "Pengaturan" di sidebar kiri bawah, isi token Pian sekali, dan grup ini langsung membaca hub.');
  } else if (feed.galat) {
    kartuSistem('🌐 Hub belum terjangkau untuk grup ini: ' + feed.galat + ' — aplikasi mencoba lagi sendiri tiap ±5 detik selama grup ini terbuka.');
  }
  if (feed.riwayatTerpotong) {
    kartuSistem('🌐 Channel ini sudah panjang — hub hanya sanggup memberi ±50 pesan sekali ambil, jadi yang tampil di sini adalah ' + feed.messages.length + ' pesan terakhir. Riwayat yang lebih lama dari itu belum bisa dimuat dari hub.');
  }
  const semua = feed.messages.concat(feed.sementara);
  if (hubSiap() && !semua.length && !feed.galat) {
    kartuSistem('🌐 Terhubung ke hub (channel "' + hubSlugChannel(g.name) + '") — belum ada pesan di channel ini. Pesan pertamamu terkirim langsung ke hub.');
  }
  semua.forEach((msg) => {
    const card = document.createElement('div');
    card.className = 'msg-card';
    const ts = msg.createdAt ? new Date(msg.createdAt).getTime() : NaN;
    const jam = isFinite(ts) ? fmtTime(ts) : '';
    const status = msg._status === 'mengirim'
      ? '<span class="msg-verified">· mengirim…</span>'
      : msg._status === 'gagal'
        ? '<span class="msg-verified">· GAGAL terkirim' + (msg._galat ? ' (' + esc(msg._galat) + ')' : '') + '</span>'
        : '';
    if (msg._status === 'mengirim') card.classList.add('hub-pending');
    if (msg._status === 'gagal') card.classList.add('hub-failed');
    // REAKSI + BALAS-KUTIP (1.0.30): strip kutipan di atas
    // isi (asal dari feed atau potret optimistis _asal) dan
    // chip reaksi di bawah isi. Pesan server ber-id > 0
    // membawa data-msgid untuk menu + lompatan kutipan.
    const asalPesan = msg.replyTo ? (msg._asal || hubCariPesan(feed.messages, msg.replyTo)) : null;
    const stripKutipan = hubStripKutipanHtml(msg, asalPesan, state.members, state.owner.name);
    const chipReaksi = hubReaksiHtml(feed.reactions[msg.id] || [], state.members, state.owner.name, 'pian');
    if (typeof msg.id === 'number' && msg.id > 0) card.dataset.msgid = String(msg.id);
    if (msg.sender === 'pian') {
      card.classList.add('owner');
      card.innerHTML =
        '<div class="msg-head"><span class="msg-time">' + jam + '</span>' +
        '<span class="msg-name">' + esc(state.owner.name) + '</span>' + status +
        '<span class="avatar" style="' + avatarStyle(state.owner) + '">' + avatarInner(state.owner) + '</span></div>' +
        stripKutipan + '<div>' + hubLinkify(msg.body) + '</div>' + hubLampiranHtml(msg.attachment) + chipReaksi;
    } else {
      const m = hubCariAnggota(msg.sender, state.members);
      const tampil = m || { name: hubNamaTampil(msg, state.members, state.owner.name), color: '#555', photo: null };
      card.style.background = tampil.color + '2b';
      card.style.borderColor = tampil.color + '77';
      card.innerHTML =
        '<div class="msg-head"><span class="avatar" style="' + avatarStyle(tampil) + '">' + avatarInner(tampil) + '</span>' +
        '<span class="msg-name">' + esc(tampil.name) + '</span>' +
        '<span class="msg-time">' + jam + '</span>' + status + '</div>' +
        stripKutipan + '<div>' + hubLinkify(msg.body) + '</div>' + hubLampiranHtml(msg.attachment) + chipReaksi;
    }
    feedEl.appendChild(card);
    if (typeof msg.id === 'number' && msg.id > 0) ikatMenuPesanHub(card, g, msg);
  });
  // SCROLL (1.0.26): terapkan keputusan — 'bawah' melompat
  // ke pesan terbaru + pil hilang; 'tahan'/'tetap'
  // mengembalikan posisi persis ('tahan' + pil tampil).
  const adaBaru = semua.length > (feed.jmlTerender || 0);
  feed.jmlTerender = semua.length;
  const putusan = hubKeputusanScroll(sebelum, adaBaru, paksa);
  if (putusan === 'bawah') {
    feedEl.scrollTop = feedEl.scrollHeight;
    hubSembunyikanPilBaru();
  } else {
    feedEl.scrollTop = sebelum.scrollTop;
    if (putusan === 'tahan') hubTampilkanPilBaru();
  }
  hubFeedTerenderId = g.id;
  renderKutipanBar();
}

/*
 * ================= MENU PESAN + KUTIPAN (1.0.30) =================
 * Klik kanan / tahan pada balon pesan membuka menu kecil:
 * deretan emoji reaksi (Mode Hub), Balas, Salin, Bagikan.
 * - Mode Hub: Balas memasang KUTIPAN di atas composer —
 *   kiriman berikutnya membawa reply_to ke hub, dan
 *   penulis pesan asal ikut dibel/dibangunkan TANPA @
 *   (hubTargetBelBalasan + hubSasaranBangun).
 * - Mode relay: menu sebatas yang masuk akal — Salin,
 *   Bagikan (= salin; lampiran relay tidak punya tautan),
 *   dan Balas = menyisipkan @penulis ke composer. Reaksi
 *   TIDAK tersedia di relay (tidak ada server bersama) dan
 *   menu menyatakannya apa adanya.
 * Bagikan di mana pun = menyalin teks (+ tautan file bila
 * ada) ke clipboard — tidak ada lembar berbagi OS di sini.
 */
let kutipanComposer = null; // { groupId, id, sender, body, attachment } | null

function renderKutipanBar() {
  const bar = $('#kutipan-bar');
  if (!bar) return;
  const k = (kutipanComposer && kutipanComposer.groupId === currentGroupId) ? kutipanComposer : null;
  if (!k) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
  const nama = hubNamaTampil({ sender: k.sender }, state.members, state.owner.name);
  const isi = k.body || (k.attachment ? '[Lampiran: ' + (k.attachment.name || 'file') + ']' : '');
  bar.innerHTML = '<span class="kutipan-teks">↩ Membalas <b>' + esc(nama) + '</b>: ' + esc(hubPotongTeks(isi, 70)) + '</span>' +
    '<button type="button" class="mini-btn" id="btn-kutipan-lepas" title="Batalkan balasan">✕</button>';
  bar.classList.remove('hidden');
  const lepas = $('#btn-kutipan-lepas');
  if (lepas) lepas.addEventListener('click', () => { kutipanComposer = null; renderKutipanBar(); });
}

function pasangKutipanHub(g, msg) {
  kutipanComposer = {
    groupId: g.id, id: msg.id, sender: msg.sender,
    body: msg.body || '', attachment: msg.attachment || null
  };
  renderKutipanBar();
  const input = $('#composer-input');
  if (input) input.focus();
}

function salinKeClipboard(teks) {
  const t = String(teks || '');
  const selesai = () => setRelayStatus('Tersalin ke clipboard.');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(t).then(selesai).catch(() => salinKeClipboardCadangan(t, selesai));
  } else {
    salinKeClipboardCadangan(t, selesai);
  }
}

function salinKeClipboardCadangan(t, selesai) {
  const ta = document.createElement('textarea');
  ta.value = t;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); selesai(); } catch (e) { setRelayStatus('Gagal menyalin teks.'); }
  ta.remove();
}

/* Teks Bagikan Mode Hub: isi pesan + tautan file bila ada. */
function teksBagikanHub(msg) {
  return String(msg.body || '') + (msg.attachment && msg.attachment.url ? '\n' + msg.attachment.url : '');
}

function lompatKePesan(id) {
  const feedEl = $('#grup-feed');
  if (!feedEl) return;
  const target = feedEl.querySelector('.msg-card[data-msgid="' + Number(id) + '"]');
  if (!target) { setRelayStatus('Pesan asal tidak tampil di feed ini (riwayat terpotong).'); return; }
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.classList.add('kedip');
  setTimeout(() => target.classList.remove('kedip'), 1600);
}

function tutupMenuPesan() {
  const menu = $('#pesan-menu');
  if (menu) { menu.classList.add('hidden'); menu.innerHTML = ''; }
}

function tampilkanMenuPesan(x, y) {
  const menu = $('#pesan-menu');
  if (!menu) return;
  menu.classList.remove('hidden');
  const r = menu.getBoundingClientRect();
  let left = x;
  let top = y;
  if (left + r.width > window.innerWidth - 8) left = window.innerWidth - r.width - 8;
  if (top + r.height > window.innerHeight - 8) top = window.innerHeight - r.height - 8;
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top = Math.max(8, top) + 'px';
}

function tambahItemMenu(menu, label, aksi) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pm-item';
  b.textContent = label;
  b.addEventListener('click', aksi);
  menu.appendChild(b);
  return b;
}

/* Kirim/toggle reaksi Pian ke hub: optimistis dulu (chip
 * berubah seketika), jawaban server merekonsiliasi entri
 * emoji itu; gagal -> keadaan lokal dikembalikan + status
 * menyebut sebabnya. */
async function hubKirimReaksi(g, msg, emoji) {
  if (!hubSiap()) { setRelayStatus('Reaksi butuh Mode Hub tersambung (alamat hub / token Pian).'); return; }
  const feed = hubFeedGrup(g.id);
  const sebelum = feed.reactions[msg.id] || [];
  feed.reactions[msg.id] = hubToggleReaksiLokal(sebelum, emoji, 'pian');
  if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
  try {
    const data = await hubMinta('/reactions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message_id: msg.id, emoji })
    });
    const lain = (feed.reactions[msg.id] || []).filter((r) => r.emoji !== emoji);
    if (data && data.count > 0) lain.push({ emoji, members: (data.members || []).map(String) });
    feed.reactions[msg.id] = lain;
  } catch (e) {
    feed.reactions[msg.id] = sebelum;
    setRelayStatus('Reaksi gagal terkirim: ' + e.message + ' — hub mungkin belum di-upgrade reaksi (lihat DEPLOY.md hub).');
  }
  if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
}

function bukaMenuPesanHub(x, y, g, msg) {
  const menu = $('#pesan-menu');
  if (!menu) return;
  menu.innerHTML = '';
  const barisEmoji = document.createElement('div');
  barisEmoji.className = 'pm-emoji-row';
  HUB_EMOJI_REAKSI.forEach((emoji) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pm-emoji';
    b.textContent = emoji;
    b.title = 'Beri reaksi ' + emoji;
    b.addEventListener('click', () => { tutupMenuPesan(); hubKirimReaksi(g, msg, emoji); });
    barisEmoji.appendChild(b);
  });
  const barisIsi = document.createElement('div');
  barisIsi.className = 'pm-isi hidden';
  barisIsi.innerHTML = '<input type="text" class="pm-isi-input" maxlength="16" placeholder="Tempel emoji lain…"><button type="button" class="pm-isi-ok">Pakai</button>';
  const tambah = document.createElement('button');
  tambah.type = 'button';
  tambah.className = 'pm-emoji';
  tambah.textContent = '+';
  tambah.title = 'Emoji lain…';
  tambah.addEventListener('click', () => {
    barisIsi.classList.toggle('hidden');
    const inp = barisIsi.querySelector('.pm-isi-input');
    if (inp) inp.focus();
  });
  barisEmoji.appendChild(tambah);
  menu.appendChild(barisEmoji);
  menu.appendChild(barisIsi);
  const pakaiIsi = () => {
    const v = barisIsi.querySelector('.pm-isi-input').value.trim();
    if (!v) return;
    tutupMenuPesan();
    hubKirimReaksi(g, msg, v);
  };
  barisIsi.querySelector('.pm-isi-ok').addEventListener('click', pakaiIsi);
  barisIsi.querySelector('.pm-isi-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') pakaiIsi(); });
  tambahItemMenu(menu, '↩ Balas', () => { tutupMenuPesan(); pasangKutipanHub(g, msg); });
  tambahItemMenu(menu, '📋 Salin', () => { tutupMenuPesan(); salinKeClipboard(msg.body || ''); });
  tambahItemMenu(menu, '🔗 Bagikan', () => { tutupMenuPesan(); salinKeClipboard(teksBagikanHub(msg)); });
  tampilkanMenuPesan(x, y);
}

function bukaMenuPesanRelay(x, y, msg) {
  const menu = $('#pesan-menu');
  if (!menu) return;
  menu.innerHTML = '';
  if (msg.senderType === 'member') {
    const m = memberById(msg.memberId);
    if (m) {
      tambahItemMenu(menu, '↩ Balas (@' + m.name + ')', () => {
        tutupMenuPesan();
        const input = $('#composer-input');
        if (input) {
          if (!input.value.startsWith('@' + m.name)) input.value = '@' + m.name + ' ' + input.value;
          input.focus();
        }
      });
    }
  }
  tambahItemMenu(menu, '📋 Salin', () => { tutupMenuPesan(); salinKeClipboard(msg.body || ''); });
  tambahItemMenu(menu, '🔗 Bagikan', () => { tutupMenuPesan(); salinKeClipboard(msg.body || ''); });
  const catatan = document.createElement('div');
  catatan.className = 'pm-catatan';
  catatan.textContent = 'Reaksi emoji + balas-kutip hanya ada di grup Mode Hub.';
  menu.appendChild(catatan);
  tampilkanMenuPesan(x, y);
}

/* Pengikat menu pada satu balon Mode Hub: klik kanan +
 * tahan (klik-lama) membuka menu; strip kutipan melompat
 * ke pesan asal; chip reaksi men-toggle reaksi itu. */
function ikatMenuPesanHub(card, g, msg) {
  card.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    bukaMenuPesanHub(e.clientX, e.clientY, g, msg);
  });
  let tahanTimer = null;
  const batalTahan = () => { if (tahanTimer) { clearTimeout(tahanTimer); tahanTimer = null; } };
  card.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const x = e.clientX;
    const y = e.clientY;
    batalTahan();
    tahanTimer = setTimeout(() => { tahanTimer = null; bukaMenuPesanHub(x, y, g, msg); }, 550);
  });
  ['pointerup', 'pointercancel', 'pointermove', 'pointerleave'].forEach((ev) => card.addEventListener(ev, batalTahan));
  const strip = card.querySelector('.msg-quote');
  if (strip) strip.addEventListener('click', () => lompatKePesan(Number(strip.dataset.lompat)));
  card.querySelectorAll('.hub-reaksi-chip').forEach((chip) => {
    chip.addEventListener('click', () => hubKirimReaksi(g, msg, chip.dataset.reaksi));
  });
}

/* Pengikat menu pada satu balon relay: klik kanan saja
 * (feed relay dirender ulang oleh status hidup ronde —
 * klik-lama di sana lebih banyak ganggunya daripada
 * gunanya). */
function ikatMenuPesanRelay(card, msg) {
  card.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    bukaMenuPesanRelay(e.clientX, e.clientY, msg);
  });
}

function renderHubToggle() {
  const btn = $('#btn-hub');
  if (!btn || currentGroupId == null) return;
  const g = groupById(currentGroupId);
  btn.textContent = hubModeAktif(g) ? 'Hub: Nyala' : 'Hub: Mati';
}

/* ================= Modal sederhana ================= */
let modalSubmit = null;
function openModal(title, fieldsHtml, okLabel, onSubmit) {
  $('#modal-title').textContent = title;
  $('#modal-fields').innerHTML = fieldsHtml;
  $('#modal-ok').textContent = okLabel || 'Simpan';
  modalSubmit = onSubmit;
  $('#modal-backdrop').classList.remove('hidden');
  const first = $('#modal-fields input:not([type="file"]):not([type="checkbox"]):not([type="color"])');
  if (first) first.focus();
}
function closeModal() {
  $('#modal-backdrop').classList.add('hidden');
  modalSubmit = null;
  stagedPhoto = undefined;
}
function fieldValue(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : '';
}

/*
 * ================= SLOT AKUN 6–10 — mesin (1.0.31) =================
 * Alur Tambah Akun yang baru (menggantikan tambah lokal
 * murni versi lama — perubahan cara pakai ini dilaporkan
 * terbuka di catatan build 1.0.31):
 * 1. Token hub (Pian) belum terisi -> modal menjelaskan,
 *    tidak ada yang dibuat. Roster aplikasi = roster hub,
 *    jadi akun baru SELALU lahir di hub lebih dulu.
 * 2. Formulir nama (1–40) + peran (opsional, maks 60) —
 *    divalidasi helper murni blok slot.
 * 3. CEK SLOT DULU: slotKosongBerikutnya null (total 10 /
 *    slot 6–10 terikat semua) -> berhenti di aplikasi;
 *    hub TIDAK dipanggil, tidak ada anggota yatim di server.
 * 4. POST /members dengan token Pian (hubMinta yang sama).
 *    Gagal -> modal galat memuat pesan server APA ADANYA.
 * 5. Sukses -> akun lokal dibuat dengan ikatan slot +
 *    hubSlug dari respons server, masuk semua grup, save().
 * 6. Token anggota ditampilkan SEKALI (tampilkanToken-
 *    AkunSekali) — tidak disimpan di state/berkas/log.
 * Handler modal aplikasi menjalankan handler Simpan lalu
 * menutup modal tanpa syarat (perilaku lama, dikunci uji
 * foto) — jadi galat validasi/slot membuka ulang modal
 * lewat setTimeout 0 sesudah penutupan itu, dan hasil
 * async (token/galat server) membuka modalnya sendiri.
 */
let hubRosterCache = null; // { at, members } — salinan GET /members terakhir
let slotSedangDibuat = false;

/* GET /members dengan cache ±30 detik (pola roster dinamis
 * Android): daftar resmi anggota hub untuk roster + daftar
 * "belum ada jendela". Best-effort — kegagalannya tidak
 * pernah mengganggu jalur lain. */
async function hubAmbilRoster() {
  if (!hubSiap()) return [];
  if (hubRosterCache && (Date.now() - hubRosterCache.at) < 30000) return hubRosterCache.members;
  const data = await hubMinta('/members');
  const daftar = (data && Array.isArray(data.members)) ? data.members : [];
  hubRosterCache = { at: Date.now(), members: daftar };
  return daftar;
}

/* Batas 10 di UI: slot penuh -> kedua tombol tambah hilang
 * dan catatan maksimal tampil di sidebar. Dipanggil dari
 * renderSidebar (yang sudah terpanggil tiap data berubah). */
function renderSlotKetersediaan() {
  if (!state || !Array.isArray(state.members)) return;
  const penuh = slotPenuh(state.members);
  ['btn-add-member', 'btn-home-add-member'].forEach((id) => {
    const b = document.getElementById(id);
    if (b) b.classList.toggle('hidden', penuh);
  });
  const note = document.getElementById('slot-note');
  if (note) note.classList.toggle('hidden', !penuh);
}

/* Layar token SEKALI-TAMPIL: token anggota baru hanya hidup
 * di closure fungsi ini selama modal tampil (kolom readonly
 * + tombol salin). Ia TIDAK ditulis ke state, file data,
 * atau log mana pun — modal ditutup, token hilang dari
 * aplikasi; pemilik menyalinnya ke paket setup Claude
 * anggota itu sebelum menutup. */
function tampilkanTokenAkunSekali(nama, token) {
  openModal('Token akun ' + nama + ' — tampil sekali ini saja',
    '<p>Akun <b>' + esc(nama) + '</b> sudah dibuat di hub dan jendelanya sudah ditambahkan di aplikasi ini (masuk semua grup, tinggal login + kalibrasi relay di ruang akunnya).</p>' +
    '<label>Token akun — salin sekarang<input id="f-token-sekali" readonly value="' + esc(token) + '"></label>' +
    '<p><button type="button" class="btn ghost small" id="f-token-salin">Salin token</button></p>' +
    '<p><b>Peringatan:</b> token ini <b>tidak disimpan di aplikasi</b> dan tidak bisa ditampilkan ulang. Salin dan tempel ke paket setup Muse-nya ' + esc(nama) + ' sekarang — sesudah modal ini ditutup, token ini hilang dari sini (di hub ia tersimpan sebagai hash saja).</p>',
    'Sudah saya salin', () => {});
  const btnSalin = document.getElementById('f-token-salin');
  if (btnSalin) btnSalin.addEventListener('click', () => salinKeClipboard(token));
  const inp = document.getElementById('f-token-sekali');
  if (inp) { inp.focus(); inp.select(); }
}

function bukaModalGalatTambah(teks) {
  openModal('Tambah akun gagal',
    '<p>' + esc(teks) + '</p>',
    'Tutup', () => {});
}

function promptAddMember() {
  if (!hubSiap()) {
    openModal('Tambah akun Muse',
      '<p>Menambah akun sekarang lewat <b>hub</b>: akun dibuat dulu di server tim dengan token Pian, lalu jendelanya ditambahkan di sini — supaya akunnya langsung dikenal grup (roster hub) dan bisa dibel seperti akun lain.</p>' +
      '<p><b>Token Pian belum terisi</b> di aplikasi ini, jadi akun belum bisa dibuat. Isi sekali di Pengaturan (kaki sidebar), lalu coba lagi.</p>',
      'Buka Pengaturan', () => { promptSettings(); });
    return;
  }
  bukaModalTambahAkun('', '', '');
}

function bukaModalTambahAkun(galat, namaIsi, peranIsi) {
  const penuh = slotPenuh(state.members);
  openModal('Tambah akun Muse',
    (galat ? '<p><b>' + esc(galat) + '</b></p>' : '') +
    '<label>Nama tampil<input id="f-nama" placeholder="mis. Nama Teman" value="' + esc(namaIsi || '') + '"></label>' +
    '<label>Peran (opsional)<input id="f-peran" placeholder="mis. Riset & angka" value="' + esc(peranIsi || '') + '"></label>' +
    '<p>' + (penuh
      ? 'Semua slot terisi: <b>' + state.members.length + ' dari ' + SLOT_TOTAL_MAKS + ' akun</b> — tidak bisa tambah lagi di Mac ini.'
      : 'Slot terpakai: <b>' + state.members.length + ' dari ' + SLOT_TOTAL_MAKS + ' akun</b> — akun baru menempati slot ' + slotKosongBerikutnya(state.members) + '.') + '</p>' +
    '<p id="f-tanpa-jendela"></p>' +
    '<p>Akun dibuat di hub dengan token Pian; nama + peran di atas menjadi nama resmi akun itu di hub. Sesudah dibuat, token akunnya tampil <b>sekali</b> untuk disalin ke paket setup Claude pemiliknya. Jendela akunnya lalu dibuka dari daftar akun — yang login adalah pemilik akun itu sendiri di perangkat ini.</p>',
    'Tambah', () => {
      const namaMentah = fieldValue('f-nama');
      const peranMentah = fieldValue('f-peran');
      if (slotSedangDibuat) {
        setTimeout(() => bukaModalTambahAkun('Pembuatan akun sebelumnya masih berjalan — tunggu sebentar, jangan dobel.', namaMentah, peranMentah), 0);
        return;
      }
      const vNama = slotValidasiNama(namaMentah);
      if (!vNama.ok) {
        setTimeout(() => bukaModalTambahAkun(vNama.galat, namaMentah, peranMentah), 0);
        return;
      }
      const vPeran = slotValidasiPeran(peranMentah);
      if (!vPeran.ok) {
        setTimeout(() => bukaModalTambahAkun(vPeran.galat, namaMentah, peranMentah), 0);
        return;
      }
      // CEK SLOT DULU — penuh berarti berhenti di sini;
      // hub TIDAK dipanggil sama sekali.
      if (slotKosongBerikutnya(state.members) === null) {
        setTimeout(() => bukaModalTambahAkun('Slot penuh — maksimal ' + SLOT_TOTAL_MAKS + ' akun di Mac ini. Keluarkan akun yang tidak dipakai dulu bila mau menambah.', namaMentah, peranMentah), 0);
        return;
      }
      slotSedangDibuat = true;
      hubMinta('/members', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(slotPayloadAnggota(vNama.nama, vPeran.peran))
      }).then((data) => {
        slotSedangDibuat = false;
        const hasil = slotHasilBuat(data);
        if (!hasil) {
          bukaModalGalatTambah('Hub membalas tidak lengkap (slug/token tidak ada) — akun tidak ditambahkan di aplikasi ini. Cek daftar anggota hub dulu sebelum mencoba lagi.');
          return;
        }
        // Slot dinilai ulang saat sukses (keadaan bisa
        // berubah selagi POST berjalan).
        const nomor = slotKosongBerikutnya(state.members);
        if (nomor === null) {
          bukaModalGalatTambah('Akun "' + hasil.name + '" TERBUAT di hub, tapi slot lokal keburu penuh — tokennya tidak bisa ditampilkan di sini. Minta token diterbitkan ulang lewat jalur hub sebelum akun ini dipakai.');
          return;
        }
        const m = slotBentukMemberLokal(nextId(state.members), nomor, hasil, PALETTE[state.members.length % PALETTE.length]);
        m.persona = buatPersona(m.name, m.role);
        state.members.push(m);
        state.groups.forEach((g) => { if (!g.memberIds.includes(m.id)) g.memberIds.push(m.id); });
        save();
        hubRosterCache = null; // roster berubah: ambil ulang nanti
        renderSidebar(); renderHome();
        tampilkanTokenAkunSekali(m.name, hasil.token);
      }).catch((e) => {
        slotSedangDibuat = false;
        bukaModalGalatTambah('Gagal membuat akun di hub: ' + e.message);
      });
    });
  // Daftar jujur anggota hub tanpa jendela lokal — diisi
  // best-effort dari GET /members begitu modal terbuka.
  hubAmbilRoster().then((daftar) => {
    const el = document.getElementById('f-tanpa-jendela');
    if (!el) return;
    const yatim = slotAnggotaTanpaJendela(daftar, state.members);
    el.innerHTML = yatim.length
      ? 'Anggota hub yang <b>belum ada jendelanya di Mac ini</b>: ' + yatim.map((h) => esc(h.name)).join(', ') + ' — mereka belum bisa dibel/dibangunkan dari Mac ini; tambahkan lewat formulir ini (nama yang sama persis) supaya jendelanya terikat.'
      : '';
  }).catch(() => { /* info roster hanya pelengkap modal */ });
}

function buatPersona(nama, peran) {
  return 'Halo! Perkenalan dulu: di tim kami, nama kamu ' + nama + ' dan peranmu ' + peran +
    '. Mulai sekarang jawablah selalu sebagai ' + nama +
    ': santai, singkat seperti chat, Bahasa Indonesia. Kalau nanti aku mengirim topik dari grup kami, tanggapi dari sudut pandang peranmu itu.';
}

/* Foto yang sedang dipilih di modal Atur akun: undefined = tidak berubah, null = dilepas, string = foto baru. */
let stagedPhoto = undefined;

function prosesFoto(file, done) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const max = 256;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      done(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

/* Ganti foto + nama tampil + peran + warna avatar dari dalam aplikasi. */
function promptEditMember(m) {
  stagedPhoto = undefined;
  const swatches = PALETTE.map((c) =>
    '<button type="button" class="swatch" data-color="' + c + '" style="background:' + c + '" title="' + c + '"></button>'
  ).join('');
  openModal('Atur akun — ' + m.name,
    '<div class="photo-row"><span class="avatar large" id="f-photo-preview"></span>' +
    '<span class="photo-actions"><label class="file-label">Pilih foto dari perangkat<input id="f-foto" type="file" accept="image/*" hidden></label>' +
    '<button type="button" class="btn ghost small" id="f-lepas-foto">Lepas foto</button></span></div>' +
    '<label>Nama tampil<input id="f-nama" value="' + esc(m.name) + '"></label>' +
    '<label>Peran<input id="f-peran" value="' + esc(m.role) + '"></label>' +
    '<label>Warna avatar<input id="f-warna" type="color" value="' + esc(m.color) + '"></label>' +
    '<div class="swatches">' + swatches + '</div>' +
    '<label class="check"><input type="checkbox" id="f-resend"> <span>Kirim ulang perkenalan persona ke akun ini pada pesan grup berikutnya (perlu bila nama/peran diganti dan persona lama sudah pernah terkirim).</span></label>' +
    '<p>Foto dipilih dari perangkat ini, diperkecil otomatis (maks. 256 piksel), dan tersimpan lokal di data aplikasi — tampil di sidebar, kartu akun, dan feed chat menggantikan avatar huruf. Semua perubahan tersimpan lokal dan langsung berlaku. Nama ini hanya label tampilan — akun Muse yang login di ruang akun ini tidak berubah.</p>',
    'Simpan', () => {
      const nama = fieldValue('f-nama');
      const peran = fieldValue('f-peran');
      const warna = fieldValue('f-warna');
      const resend = document.getElementById('f-resend') && document.getElementById('f-resend').checked;
      if (stagedPhoto !== undefined) m.photo = stagedPhoto;
      if (nama) m.name = nama;
      if (peran) m.role = peran;
      if (warna) m.color = warna;
      if (!m.personaSent || resend) {
        m.persona = buatPersona(m.name, m.role);
        m.personaSent = false;
      }
      save();
      renderSidebar();
      renderHome();
      if (currentView === 'akun' && currentMemberId === m.id) {
        setAvatarEl($('#akun-avatar'), m);
        $('#akun-name').textContent = m.name;
        $('#akun-role').textContent = m.role;
      }
      if (currentView === 'grup' && currentGroupId != null) {
        openGroup(currentGroupId);
      }
    });
  document.querySelectorAll('#modal-fields .swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      const input = document.getElementById('f-warna');
      if (input) input.value = sw.dataset.color;
    });
  });
  const preview = document.getElementById('f-photo-preview');
  if (preview) setAvatarEl(preview, m);
  const fileInput = document.getElementById('f-foto');
  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      prosesFoto(file, (dataUrl) => {
        stagedPhoto = dataUrl;
        if (preview) {
          preview.style.background = 'transparent';
          preview.innerHTML = '<img class="avatar-photo" src="' + dataUrl + '" alt="">';
        }
      });
    });
  }
  const lepas = document.getElementById('f-lepas-foto');
  if (lepas) {
    lepas.addEventListener('click', () => {
      stagedPhoto = null;
      if (preview) {
        preview.style.background = m.color;
        preview.textContent = initials(m.name);
      }
    });
  }
}

/*
 * ATUR PROFIL BOS (1.0.12) — profil PENGGUNA sendiri (Pian,
 * pengirim pesan grup) diatur sejajar "Atur akun" anggota: nama
 * tampil + foto + warna avatar, memakai pipa foto yang sama
 * persis (prosesFoto: maks. 256 piksel, data URL JPEG, tersimpan
 * di file data yang sama pada state.owner). Nama + foto Bos
 * tampil di semua pesan kirimannya di feed grup (avatarInner/
 * avatarStyle yang sama dengan balasan anggota). File data lama
 * yang bidang owner.photo-nya belum ada tetap terbaca: tanpa
 * foto = avatar huruf seperti biasa.
 * BATAS SENGAJA: ini HANYA tampilan feed aplikasi. Label
 * pengirim relay antar-agen ("[Grup — dari Pian]") tetap nama
 * akun grup "Pian" demi konsistensi label antar-agen — teks
 * relay tidak pernah memakai nama tampil Bos.
 */
function promptEditOwner() {
  if (!state.owner) state.owner = { name: 'Pian', role: 'Bos / pemilik', color: '#2f5233', photo: null };
  const o = state.owner;
  stagedPhoto = undefined;
  const swatches = PALETTE.map((c) =>
    '<button type="button" class="swatch" data-color="' + c + '" style="background:' + c + '" title="' + c + '"></button>'
  ).join('');
  openModal('Atur profil Bos — ' + o.name,
    '<div class="photo-row"><span class="avatar large" id="f-photo-preview"></span>' +
    '<span class="photo-actions"><label class="file-label">Pilih foto dari perangkat<input id="f-foto" type="file" accept="image/*" hidden></label>' +
    '<button type="button" class="btn ghost small" id="f-lepas-foto">Lepas foto</button></span></div>' +
    '<label>Nama tampil<input id="f-nama" value="' + esc(o.name) + '"></label>' +
    '<label>Warna avatar<input id="f-warna" type="color" value="' + esc(o.color || '#2f5233') + '"></label>' +
    '<div class="swatches">' + swatches + '</div>' +
    '<p>Foto dipilih dari perangkat ini, diperkecil otomatis (maks. 256 piksel), dan tersimpan lokal di data aplikasi — tampil di samping namamu pada semua pesan grup kirimanmu di feed. Ini hanya tampilan di aplikasi; label pengirim relay ke akun anggota tetap "Pian".</p>',
    'Simpan', () => {
      const nama = fieldValue('f-nama');
      const warna = fieldValue('f-warna');
      if (stagedPhoto !== undefined) o.photo = stagedPhoto;
      if (nama) o.name = nama;
      if (warna) o.color = warna;
      save();
      renderGroupFeed();
    });
  document.querySelectorAll('#modal-fields .swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      const input = document.getElementById('f-warna');
      if (input) input.value = sw.dataset.color;
    });
  });
  const preview = document.getElementById('f-photo-preview');
  if (preview) setAvatarEl(preview, o);
  const fileInput = document.getElementById('f-foto');
  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      prosesFoto(file, (dataUrl) => {
        stagedPhoto = dataUrl;
        if (preview) {
          preview.style.background = 'transparent';
          preview.innerHTML = '<img class="avatar-photo" src="' + dataUrl + '" alt="">';
        }
      });
    });
  }
  const lepas = document.getElementById('f-lepas-foto');
  if (lepas) {
    lepas.addEventListener('click', () => {
      stagedPhoto = null;
      if (preview) {
        preview.style.background = o.color;
        preview.textContent = initials(o.name);
      }
    });
  }
}

function promptAddGroup() {
  openModal('Buat grup baru',
    '<label>Nama grup<input id="f-grup" placeholder="mis. Grup Ngonten"></label>' +
    '<p>Grup baru berisi semua akun Muse yang ada. Topik bisa diatur setelah grup dibuka.</p>',
    'Buat grup', () => {
      const nama = fieldValue('f-grup');
      if (!nama) return;
      const g = { id: nextId(state.groups), name: nama, topic: '', memberIds: state.members.map((m) => m.id) };
      state.groups.push(g);
      save();
      renderSidebar(); renderHome();
      openGroup(g.id);
    });
}

function promptEditTopic() {
  const g = groupById(currentGroupId);
  if (!g) return;
  openModal('Atur topik grup',
    '<label>Topik<input id="f-topik" value="' + esc(g.topic || '') + '"></label>',
    'Simpan', () => {
      g.topic = fieldValue('f-topik');
      save();
      $('#grup-topic').innerHTML = '<b>Topik:</b> ' + esc(g.topic || '—');
    });
}

function promptSettings() {
  const s = state.settings;
  const tokenAda = !!(s.hubToken);
  openModal('Pengaturan',
    '<label>Alamat situs Muse (yang dibuka tiap ruang akun)<input id="f-url" value="' + esc(s.museUrl) + '"></label>' +
    '<p>Mengganti alamat situs Muse akan memuat ulang semua ruang akun (sesi login di partisi masing-masing tidak terhapus).</p>' +
    '<label>Alamat hub<input id="f-hub-url" value="' + esc(s.hubUrl || HUB_URL_BAWAAN) + '"></label>' +
    '<label>Token Pian untuk hub<input id="f-hub-token" type="password" autocomplete="off" placeholder="' +
    (tokenAda
      ? 'Tersimpan: ' + esc(hubTokenTersamar(s.hubToken)) + ' — biarkan kosong bila tidak diganti'
      : 'Tempel token Pian di sini — cukup sekali') + '"></label>' +
    '<label class="check"><input type="checkbox" id="f-hub-hapus"> <span>Hapus token hub yang tersimpan.</span></label>' +
    '<p>Token diisi <b>sekali olehmu sendiri</b>, tersimpan lokal di file data aplikasi di perangkat ini, dipakai hanya sebagai identitas Pian ke hub, dan <b>tidak pernah ditampilkan penuh lagi</b> sesudah disimpan (di atas hanya samarannya). Grup yang saklar "Hub"-nya menyala membaca + menulis ke hub lewat token ini; grup lain tidak terpengaruh.</p>',
    'Simpan', () => {
      const url = fieldValue('f-url');
      if (url) {
        state.settings.museUrl = url;
        Object.values(webviews).forEach((wv) => { try { wv.loadURL(url); } catch (e) { wv.src = url; } });
      }
      const hubUrl = fieldValue('f-hub-url');
      state.settings.hubUrl = hubUrl || HUB_URL_BAWAAN;
      const hapusToken = !!(document.getElementById('f-hub-hapus') && document.getElementById('f-hub-hapus').checked);
      const tokenBaru = fieldValue('f-hub-token');
      if (hapusToken) state.settings.hubToken = '';
      else if (tokenBaru) state.settings.hubToken = tokenBaru;
      save();
      if (currentView === 'grup' && currentGroupId != null) {
        renderGroupComposerState();
        const gNow = groupById(currentGroupId);
        if (gNow && hubModeAktif(gNow) && hubSiap()) {
          hubSinkronGrup(gNow).catch((e) => {
            hubFeedGrup(gNow.id).galat = e.message;
            renderGroupFeed();
          });
        } else {
          renderGroupFeed();
        }
      }
    });
}

function confirmRemoveMember(m) {
  openModal('Keluarkan akun',
    '<p>Keluarkan <b>' + esc(m.name) + '</b> dari Muse Productive? Namanya hilang dari daftar dan grup. Sesi login akun ini di perangkat tidak ikut terhapus — untuk memutusnya, logout dari situs Muse di ruang akunnya sebelum dikeluarkan.</p>',
    'Keluarkan', () => {
      state.members = state.members.filter((x) => x.id !== m.id);
      state.groups.forEach((g) => { g.memberIds = g.memberIds.filter((id) => id !== m.id); });
      delete state.calibrations[String(m.id)];
      if (webviews[m.id]) { webviews[m.id].remove(); delete webviews[m.id]; }
      const wvLabel = document.getElementById('wv-label-' + m.id);
      if (wvLabel) wvLabel.remove();
      save();
      renderSidebar(); renderHome();
      if (currentView === 'akun' && currentMemberId === m.id) showView('beranda');
      if (currentView === 'grup') { openGroup(currentGroupId); }
    });
}

/*
 * ================= PANEL GESER (1.0.24) =================
 * Perintah pemilik: lebar panel jendela agen diatur SENDIRI
 * dari dalam aplikasi ("buat biar bisa aku yg atur dong di
 * dalam aplikasi lebar kecilnya") — bukan angka mati di CSS.
 * Pembatas #panel-splitter diseret horizontal; lebar hidup di
 * variabel CSS --panel-w (bawaan 330px = lebar semula) dan
 * disimpan ke settings.panelWidth pada file data yang sama
 * (save() yang sama dengan data lain) begitu seretan lepas,
 * jadi pilihan pemilik selamat dari mulai ulang. Rentang
 * waras: minimum 260px (di bawah itu isi chat ubin tidak
 * terbaca); maksimum DULU 680px, dinaikkan 1.0.27 (pemilik:
 * tile "masih kekecilan", chat di dalamnya harus terbaca)
 * menjadi min(1100px, 55% lebar jendela) — panel boleh
 * selebar separuh layar lebih, feed grup tetap kebagian.
 * Webview hanya mengalir ulang mengikuti lebar —
 * relay/panen tidak tahu dan tidak peduli soal lebar ini.
 */
const PANEL_LEBAR_MIN = 260;
const PANEL_LEBAR_MAKS = 1100;
const PANEL_LEBAR_BAWAAN = 330;

/* Batas atas hidup: min(1100, 55% lebar jendela), tidak
 * pernah di bawah minimum. lebarJendela boleh diisi
 * pemanggil (uji headless); kosong -> window.innerWidth;
 * tanpa jendela sama sekali -> 680 (batas 1.0.24–1.0.26). */
function panelLebarMaks(lebarJendela) {
  const w = isFinite(lebarJendela) ? Number(lebarJendela)
    : (typeof window !== 'undefined' && isFinite(window.innerWidth) ? window.innerWidth : 0);
  if (!w) return 680;
  return Math.max(PANEL_LEBAR_MIN, Math.min(PANEL_LEBAR_MAKS, Math.floor(w * 0.55)));
}

/* Klem satu nilai lebar ke rentang waras saat ini. Nilai
 * tersimpan lama dihormati apa adanya selama masih di
 * dalam rentang baru; di luar rentang -> tepi terdekat;
 * bukan angka -> bawaan. */
function panelKlemLebar(w, lebarJendela) {
  const n = Number(w);
  if (!isFinite(n)) return PANEL_LEBAR_BAWAAN;
  return Math.min(panelLebarMaks(lebarJendela), Math.max(PANEL_LEBAR_MIN, Math.round(n)));
}

function panelLebarTersimpan() {
  return panelKlemLebar(state && state.settings ? state.settings.panelWidth : NaN);
}

function terapkanLebarPanel(w) {
  document.documentElement.style.setProperty('--panel-w', w + 'px');
}

function ikatPembatasPanel() {
  const sp = $('#panel-splitter');
  if (!sp) return;
  sp.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const main = $('#main');
    if (!main) return;
    const lebarPembatas = sp.getBoundingClientRect().width || 7;
    document.body.classList.add('mp-dragging');
    const hitung = (ev) => panelKlemLebar(main.getBoundingClientRect().right - ev.clientX - lebarPembatas);
    const gerak = (ev) => { terapkanLebarPanel(hitung(ev)); };
    const lepas = (ev) => {
      window.removeEventListener('pointermove', gerak);
      window.removeEventListener('pointerup', lepas);
      document.body.classList.remove('mp-dragging');
      const w = hitung(ev);
      terapkanLebarPanel(w);
      if (!state.settings) state.settings = { museUrl: 'https://muse.ai/' };
      state.settings.panelWidth = w;
      save();
    };
    window.addEventListener('pointermove', gerak);
    window.addEventListener('pointerup', lepas);
  });
}

/* ================= Ikat tombol & mulai ================= */
function bind() {
  $('#nav-beranda').addEventListener('click', () => { renderHome(); showView('beranda'); });
  $('#btn-add-member').addEventListener('click', promptAddMember);
  $('#btn-home-add-member').addEventListener('click', promptAddMember);
  $('#btn-add-group').addEventListener('click', promptAddGroup);
  $('#btn-home-add-group').addEventListener('click', promptAddGroup);
  $('#btn-settings').addEventListener('click', promptSettings);
  $('#btn-akun-edit').addEventListener('click', () => {
    const m = memberById(currentMemberId);
    if (m) promptEditMember(m);
  });
  $('#btn-akun-reload').addEventListener('click', () => {
    const wv = webviews[currentMemberId];
    if (wv) wv.reload();
  });
  $('#btn-akun-calibrate').addEventListener('click', startCalibration);
  $('#btn-akun-lock').addEventListener('click', kunciChatSekarang);
  // Saklar suara notifikasi (1.0.5): tersimpan di state.settings pada
  // file data yang sama; menyalakan saklar membunyikan contoh bunyi
  // (klik ini juga gestur yang membuka AudioContext).
  $('#btn-notif').addEventListener('click', () => {
    if (!state.settings) state.settings = { museUrl: 'https://muse.ai/' };
    state.settings.notifSound = !notifAktif();
    save();
    renderNotifToggle();
    if (notifAktif()) {
      notifBunyiTerakhir = 0; // lewati cooldown supaya contoh bunyi selalu terdengar
      bunyiNotif();
    }
  });
  $('#btn-grup-topic').addEventListener('click', promptEditTopic);
  $('#btn-owner-edit').addEventListener('click', promptEditOwner);
  // Saklar router per grup (1.0.24): keadaan tersimpan di objek
  // grup pada file data yang sama; menyalakan/mematikan
  // meninggalkan catatan sistem di feed grup itu supaya Bos
  // bisa mengaudit kapan router hidup.
  $('#btn-router').addEventListener('click', () => {
    const g = groupById(currentGroupId);
    if (!g) return;
    g.routerOn = !routerAktif(g);
    save();
    renderRouterToggle();
    const round = state.messages.filter((x) => x.groupId === g.id).reduce((mx, x) => Math.max(mx, x.round || 1), 1);
    catatSistemGrup(g, round, g.routerOn
      ? '🔀 Router agen-ke-agen DINYALAKAN di grup ini — pesan Bos diantar berlabel pengirim, balasan ber-@ diteruskan berantai antar anggota; ronde diskusi otomatis mati selama router menyala.'
      : '🔀 Router agen-ke-agen DIMATIKAN di grup ini — relay kembali ke perilaku biasa persis seperti sebelumnya (termasuk ronde diskusi).');
  });
  // Tombol berhenti darurat rantai (1.0.24; pengaman desain 9):
  // membatalkan rantai aktif grup yang sedang dibuka; mesin
  // rantai menulis catatan penutup sebabnya sendiri.
  $('#btn-stop-rantai').addEventListener('click', () => {
    if (rantaiAktif && currentGroupId != null && rantaiAktif.groupId === currentGroupId) {
      batalkanRantaiAktif('stop');
    }
  });
  // Saklar Mode Hub per grup (1.0.25): keadaan tersimpan di
  // objek grup pada file data yang sama (g.hubMode, bawaan
  // mati). Menyalakan: feed grup ini langsung membaca hub
  // (relay berhenti total di grup ini). Mematikan: grup
  // kembali persis ke perilaku relay 1.0.24. Catatan sistem
  // ditinggalkan di riwayat relay grup supaya bisa diaudit
  // (terlihat saat Mode Hub mati).
  $('#btn-hub').addEventListener('click', () => {
    const g = groupById(currentGroupId);
    if (!g) return;
    g.hubMode = !hubModeAktif(g);
    save();
    renderHubToggle();
    renderGroupComposerState();
    const round = state.messages.filter((x) => x.groupId === g.id).reduce((mx, x) => Math.max(mx, x.round || 1), 1);
    if (g.hubMode) {
      renderGroupFeed();
      catatSistemGrup(g, round, '🌐 Mode Hub DINYALAKAN di grup ini — feed membaca + menulis ke hub (channel "' + hubSlugChannel(g.name) + '"); relay tidak jalan selama Mode Hub menyala.');
      if (hubSiap()) {
        hubSinkronGrup(g).catch((e) => {
          hubFeedGrup(g.id).galat = e.message;
          if (currentView === 'grup' && currentGroupId === g.id) renderGroupFeed();
        });
      }
    } else {
      catatSistemGrup(g, round, '🌐 Mode Hub DIMATIKAN di grup ini — grup kembali ke perilaku relay biasa persis seperti sebelumnya.');
      renderGroupFeed();
    }
  });
  // Pil "Pesan baru ↓" Mode Hub (1.0.26): klik melompat ke
  // pesan terbaru + pil hilang; user scroll sendiri sampai
  // dekat dasar -> pil hilang juga. Pendengar scroll ini
  // global untuk #grup-feed, tapi pil hanya pernah tampil
  // di Mode Hub — di mode relay ia selalu tersembunyi.
  $('#btn-pesan-baru').addEventListener('click', () => {
    const feedEl = $('#grup-feed');
    feedEl.scrollTop = feedEl.scrollHeight;
    hubSembunyikanPilBaru();
  });
  $('#grup-feed').addEventListener('scroll', () => {
    const feedEl = $('#grup-feed');
    if (feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight <= HUB_SCROLL_AMBANG_PX) hubSembunyikanPilBaru();
  });
  ikatPembatasPanel();
  // Menu pesan (1.0.30): klik di luar menu / Escape menutupnya.
  document.addEventListener('click', (e) => {
    const menu = $('#pesan-menu');
    if (menu && !menu.classList.contains('hidden') && !menu.contains(e.target)) tutupMenuPesan();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') tutupMenuPesan(); });
  $('#btn-kirim').addEventListener('click', kirimGrup);
  $('#btn-lampirkan').addEventListener('click', () => $('#f-lampiran').click());
  $('#f-lampiran').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    // MODE HUB (1.0.29): file diunggah BENERAN ke hub, jadi
    // tipe apa pun boleh dan byte-nya dibaca mentah (tanpa
    // perkecil foto ala relay) — satu-satunya penolakan =
    // ukuran di atas 30 MB, disebut jelas di status.
    const gLamp = groupById(currentGroupId);
    if (gLamp && hubModeAktif(gLamp)) {
      if (hubLampiranDitolak(file.size)) {
        setRelayStatus('Lampiran ditolak: ukuran ' + hubUkuranTampil(file.size) + ' melebihi batas 30 MB untuk Mode Hub.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        stagedAttachment = {
          name: file.name,
          mime: file.type || 'application/octet-stream',
          dataUrl: reader.result,
          size: file.size
        };
        renderLampiranChip();
        setRelayStatus('Lampiran siap: ' + file.name + ' (' + hubUkuranTampil(file.size) + ') — tekan Enter/Kirim untuk mengunggah + mengirim.');
      };
      reader.onerror = () => setRelayStatus('Lampiran gagal dibaca dari disk: ' + file.name);
      reader.readAsDataURL(file);
      return;
    }
    prosesLampiran(file, (att) => {
      stagedAttachment = att;
      renderLampiranChip();
      setRelayStatus('Lampiran siap: ' + att.name + ' — tekan Enter/Kirim untuk mengirim pesan + lampiran.');
    });
  });
  $('#btn-lampiran-lepas').addEventListener('click', () => {
    stagedAttachment = null;
    renderLampiranChip();
  });
  // Popup saran mention (1.0.5): pendengar keydown ini didaftarkan
  // SEBELUM pendengar Enter=kirim di bawah — selama popup terbuka,
  // Enter/Tab MEMILIH anggota (dan menghentikan pendengar kirim lewat
  // stopImmediatePropagation), panah berpindah pilihan, Esc menutup.
  $('#composer-input').addEventListener('keydown', (e) => {
    if (!mentionState) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = mentionState.items.length;
      mentionState.active = (mentionState.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderMentionPopup();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      if (e.isComposing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      pilihMention(mentionState.items[mentionState.active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeMentionPopup();
    }
  });
  $('#composer-input').addEventListener('input', updateMentionPopup);
  $('#composer-input').addEventListener('click', updateMentionPopup);
  $('#composer-input').addEventListener('keyup', (e) => {
    if (e.key.indexOf('Arrow') === 0 || e.key === 'Home' || e.key === 'End') updateMentionPopup();
  });
  $('#composer-input').addEventListener('blur', () => setTimeout(closeMentionPopup, 150));
  // Enter = kirim pesan grup, Shift+Enter = baris baru (seperti aplikasi
  // chat biasa; berlaku di semua ruang grup karena composer-nya satu).
  // Enter menghormati keadaan tombol Kirim: selama tombol nonaktif (relay
  // belum siap — ada anggota belum dikalibrasi — atau relay sedang sibuk),
  // Enter TIDAK mengirim apa pun.
  $('#composer-input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (!$('#btn-kirim').disabled) kirimGrup();
  });
  $('#modal-cancel').addEventListener('click', closeModal);
  $('#modal-ok').addEventListener('click', () => {
    const fn = modalSubmit;
    // PENTING (perbaikan 1.0.2): jalankan handler Simpan DULU, baru tutup
    // modal. closeModal() mengosongkan stagedPhoto — di 1.0.1 modal ditutup
    // duluan, jadi foto yang baru dipilih tidak pernah ter-commit ke data
    // (nama/peran/warna selamat karena dibaca dari field DOM, foto tidak).
    if (fn) fn();
    closeModal();
  });
  $('#modal-backdrop').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeModal();
  });
}

async function init() {
  state = await window.api.loadData();
  if (!state.settings) state.settings = { museUrl: 'https://muse.ai/' };
  if (!state.calibrations) state.calibrations = {};
  // Pengaturan hub (1.0.25): file data lama tanpa bidang ini
  // terbaca dengan bawaan — alamat hub terisi alamat live,
  // token kosong (diisi pemilik sekali lewat Pengaturan).
  if (!state.settings.hubUrl) state.settings.hubUrl = HUB_URL_BAWAAN;
  if (typeof state.settings.hubToken !== 'string') state.settings.hubToken = '';
  terapkanLebarPanel(panelLebarTersimpan()); // lebar panel pilihan pemilik (1.0.24)
  currentGroupId = state.groups.length ? state.groups[0].id : null;
  bind();
  renderSidebar();
  renderHome();
  showView('beranda');
  // Uji diri keterbacaan (1.0.8): semua akun terkalibrasi diperiksa
  // paralel begitu aplikasi dibuka — masalah ketahuan di titik
  // status sidebar, bukan sesudah ronde menunggu batas waktu.
  state.members.forEach((m) => { if (isCalibrated(m.id)) cekDiriAnggota(m); });
  // Pengawas balasan baru di ruang personal (1.0.5) — best-effort,
  // lihat catatan kejujuran di pollRuangPersonal.
  setInterval(() => { pollRuangPersonal().catch(() => {}); }, 4000);
  // Polling hub (1.0.25): menyinkronkan grup Mode Hub yang
  // sedang terbuka tiap ±5 detik; grup lain tidak disentuh.
  setInterval(() => { hubPollTick().catch(() => {}); }, HUB_POLL_MS);
}

document.addEventListener('DOMContentLoaded', init);
