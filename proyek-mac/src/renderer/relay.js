'use strict';
/*
 * Mesin relay Muse Productive.
 *
 * Cara kerja:
 * - Tiap anggota punya <webview> sendiri (partisi persisten terpisah)
 *   yang membuka situs Muse. Di dalamnya ada SATU akun Muse beneran
 *   milik teman yang login sendiri di perangkat ini.
 * - Supaya aplikasi tahu elemen mana yang harus diisi/diklik di halaman
 *   chat situs Muse, pengguna melakukan KALIBRASI dulu: mengklik
 *   3 elemen (kolom ketik, tombol kirim, balon balasan) di webview.
 *   Selector hasil klik disimpan lokal. Tanpa kalibrasi lengkap,
 *   tombol Kirim grup tidak aktif — tidak ada pesan yang terkirim.
 * - Saat Pian menekan Kirim di grup, pesan yang sama diteruskan ke
 *   chat tiap anggota lewat otomasi DOM, lalu balasan tiap anggota
 *   dipanen kembali ke feed grup dan ditandai "balasan terverifikasi".
 * - Pengiriman di halaman anggota (sejak 1.0.5) memakai ENTER di
 *   kolom ketik sebagai jalur utama; klik tombol kirim hasil
 *   kalibrasi hanya cadangan. Lihat catatan di sendMessage.
 *
 * Relay ini EKSPERIMENTAL: bila situs Muse mengubah tampilan chat-nya,
 * kalibrasi harus diulang.
 */

const CALIBRATE_SCRIPT = `
(function () {
  function uniqueSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) {
      var byId = '#' + CSS.escape(el.id);
      if (document.querySelectorAll(byId).length === 1) return byId;
    }
    var testid = el.getAttribute && el.getAttribute('data-testid');
    if (testid) {
      var byTestId = '[data-testid="' + testid + '"]';
      if (document.querySelectorAll(byTestId).length === 1) return byTestId;
    }
    var parts = [];
    var node = el;
    while (node && node.nodeType === 1 && node !== document.body) {
      var part = node.tagName.toLowerCase();
      var parent = node.parentElement;
      if (parent) {
        var sameTag = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === node.tagName; });
        if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }
  return new Promise(function (resolve) {
    var handler = function (e) {
      e.preventDefault();
      e.stopPropagation();
      document.removeEventListener('click', handler, true);
      try { resolve(uniqueSelector(e.target)); } catch (err) { resolve(''); }
    };
    document.addEventListener('click', handler, true);
  });
})()
`;

/*
 * SKRIP SUNTIK TAHAN ERROR (1.0.4) — akar throw bukti lapangan 19:45.
 *
 * Di 1.0.3 ketiga skrip suntik di bawah ini TIDAK punya try/catch sama
 * sekali, dan beberapa barisnya memang bisa melempar:
 * - document.querySelector(selector) melempar SyntaxError bila
 *   selector kalibrasi tidak valid — dan selector kalibrasi memang
 *   rawan: uniqueSelector menyusun selector data-testid dengan
 *   penggabungan string mentah, dan selector jalur posisi bisa rusak
 *   untuk elemen eksotis.
 * - Object.getOwnPropertyDescriptor(proto, 'value').set men-deref
 *   properti .set dari descriptor yang bisa undefined -> TypeError.
 * - setter.call(el, ...) melempar TypeError "Illegal invocation" bila
 *   elemen yang ditunjuk selector posisi kalibrasi bukan instance asli
 *   prototipe itu (halaman render ulang -> jalur yang sama menunjuk
 *   elemen mirip yang berbeda).
 * Satu throw saja di guest dan Electron melaporkan persis:
 * "GUEST_VIEW_MANAGER_CALL: Script failed to execute, this normally
 * means an error was thrown" — yang dilihat pemilik pada 4 dari 5
 * anggota. Obatnya: setiap skrip kini fungsi TOTAL — tiap langkah
 * dicek null-nya dan dibungkus try/catch, kegagalan menghasilkan
 * { ok:false, error:'<pesan jelas>' }, tidak pernah unhandled throw.
 */
function fillInputScript(selector, text) {
  return `
(function () {
  try {
    var el = null;
    try { el = document.querySelector(${JSON.stringify(selector)}); }
    catch (e) { return { ok: false, error: 'Selector kolom ketik tidak valid (' + e.message + '). Kalibrasi ulang?' }; }
    if (!el) return { ok: false, error: 'Kolom ketik tidak ditemukan. Sudah login? Kalibrasi masih cocok?' };
    try { el.focus(); } catch (e) { /* fokus gagal tidak fatal */ }
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      var desc = null;
      try { desc = Object.getOwnPropertyDescriptor(proto, 'value'); } catch (e) { desc = null; }
      if (!desc || typeof desc.set !== 'function') {
        return { ok: false, error: 'Kolom ketik ditemukan tapi setter nilainya tidak tersedia. Kalibrasi ulang?' };
      }
      try { desc.set.call(el, ${JSON.stringify(text)}); }
      catch (e) { return { ok: false, error: 'Kolom ketik menolak pengisian (' + e.message + '). Kalibrasi ulang?' }; }
      try {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) { /* event gagal tidak fatal */ }
      // 1.0.5: kembalikan isi elemen sesudah pengisian supaya pengirim
      // bisa MEMVERIFIKASI teksnya benar-benar ada di kolom sebelum
      // mencoba mengirim (syarat jalur Enter).
      return { ok: true, value: String(el.value == null ? '' : el.value) };
    }
    var done = false;
    try {
      document.execCommand('selectAll', false, null);
      done = document.execCommand('insertText', false, ${JSON.stringify(text)});
    } catch (e) { done = false; }
    if (!done) {
      try {
        el.innerText = ${JSON.stringify(text)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } catch (e) { return { ok: false, error: 'Gagal menulis ke kolom ketik (' + e.message + ').' }; }
    }
    // 1.0.5: isi elemen sesudah pengisian, untuk verifikasi pengirim.
    return { ok: true, value: String(el.innerText || el.textContent || '') };
  } catch (e) {
    return { ok: false, error: 'Skrip pengisian gagal (' + (e && e.message ? e.message : String(e)) + ').' };
  }
})()
`;
}

function clickScript(selector) {
  return `
(function () {
  try {
    var el = null;
    try { el = document.querySelector(${JSON.stringify(selector)}); }
    catch (e) { return { ok: false, error: 'Selector tombol kirim tidak valid (' + e.message + '). Kalibrasi ulang?' }; }
    if (!el) return { ok: false, error: 'Tombol kirim tidak ditemukan.' };
    el.click();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: 'Skrip klik kirim gagal (' + (e && e.message ? e.message : String(e)) + ').' };
  }
})()
`;
}

/*
 * SKRIP ENTER + VERIFIKASI TERKIRIM (1.0.5) — jalur kirim utama.
 *
 * Bukti lapangan 1.0.4 (screenshot pemilik 19:58): pesan error sudah
 * jelas, panen sudah tervalidasi, status hidup jalan, dan antar ke
 * Mika Tambayong BERHASIL — tapi Luna Maya, Ariel Tatum, dan Dian
 * Sastro gagal "Tombol kirim tidak ditemukan". Titik kalibrasi tombol
 * kirim ketiganya (dari batch kalibrasi awal) tidak ketemu lagi di
 * halaman: selector tombol kirim kalibrasi rapuh antar sesi/keadaan
 * halaman. Mika yang kalibrasinya paling belakangan justru jalan —
 * pola yang sama: yang menentukan bukan login atau pemanasan, tapi
 * kesegaran selector tombol.
 *
 * Obatnya: JANGAN jadikan klik tombol jalur utama. Sesudah kolom
 * terisi dan isinya terverifikasi, kirim dengan ENTER di kolom ketik
 * — perilaku bawaan UI chat web Muse (Enter mengirim, Shift+Enter
 * baris baru), tidak bergantung selector tombol sama sekali. Klik
 * tombol kalibrasi turun jadi CADANGAN, hanya dipakai bila Enter
 * tidak terbukti mengirim. Kalibrasi 3 titik lama tetap terbaca:
 * titik tombol boleh ada dan dipakai cadangan; tidak ada kewajiban
 * kalibrasi ulang untuk upgrade ini.
 *
 * enterScript menembakkan rangkaian keydown/keypress/keyup Enter
 * lengkap (key/code 'Enter', keyCode/which 13, bubbles, cancelable)
 * ke elemen kolom ketik. pressEnter di sisi host MENAMBAH input
 * tepercaya lewat webview.sendInputEvent (keyDown/keyUp 'Enter') —
 * event itu isTrusted=true, yang tidak bisa dipalsukan skrip halaman.
 * Mana pun yang didengar situs, verifikasi yang memutuskan.
 *
 * verifySentScript adalah arbiter: pesan dianggap TERKIRIM bila
 * potongan awal teks (probe) TIDAK lagi berada di kolom ketik DAN
 * (kolom sudah kosong kembali ATAU probe muncul di badan halaman
 * sebagai pesan terkirim). Selama probe masih di kolom, pesan belum
 * terkirim — Enter yang cuma menyisipkan baris baru pun terbaca
 * dengan benar sebagai belum terkirim.
 *
 * Kedua skrip adalah fungsi TOTAL seperti skrip 1.0.4 lainnya: semua
 * langkah dibungkus try/catch, kegagalan menghasilkan { ok:false } /
 * false, tidak pernah unhandled throw.
 */
function enterScript(selector) {
  return `
(function () {
  /*mp-enter*/
  try {
    var el = null;
    try { el = document.querySelector(${JSON.stringify(selector)}); }
    catch (e) { return { ok: false, error: 'Selector kolom ketik tidak valid untuk Enter (' + e.message + '). Kalibrasi ulang?' }; }
    if (!el) return { ok: false, error: 'Kolom chat tidak ditemukan untuk Enter. Sudah login? Kalibrasi masih cocok?' };
    try { el.focus(); } catch (e) { /* fokus gagal tidak fatal */ }
    var types = ['keydown', 'keypress', 'keyup'];
    for (var i = 0; i < types.length; i++) {
      var ev = null;
      try {
        ev = new KeyboardEvent(types[i], { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true });
      } catch (e) { return { ok: false, error: 'KeyboardEvent tidak tersedia (' + e.message + ').' }; }
      // keyCode/which bisa read-only sesudah konstruksi; paksa bila bisa.
      try { Object.defineProperty(ev, 'keyCode', { value: 13 }); } catch (e) { /* abaikan */ }
      try { Object.defineProperty(ev, 'which', { value: 13 }); } catch (e) { /* abaikan */ }
      try { el.dispatchEvent(ev); } catch (e) { /* event gagal tidak fatal; input tepercaya host adalah lapis kedua */ }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: 'Skrip Enter gagal (' + (e && e.message ? e.message : String(e)) + ').' };
  }
})()
`;
}

function verifySentScript(selector, probe) {
  return `
(function () {
  /*mp-verify*/
  try {
    var norm = function (s) { return String(s == null ? '' : s).replace(/\\s+/g, ' ').trim(); };
    var p = norm(${JSON.stringify(probe)});
    var el = null;
    try { el = document.querySelector(${JSON.stringify(selector)}); } catch (e) { el = null; }
    var body = '';
    try { body = norm(document.body ? (document.body.innerText || '') : ''); } catch (e) { body = ''; }
    if (!el) {
      // Kolom hilang dari DOM: hanya klaim terkirim bila teksnya
      // memang muncul di halaman sebagai pesan.
      return !!p && body.indexOf(p) !== -1;
    }
    var cur = '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') cur = norm(el.value);
    else cur = norm(el.innerText || el.textContent || '');
    if (p && cur.indexOf(p) !== -1) return false; // teks masih di kolom = belum terkirim
    if (cur === '') return true; // kolom kosong kembali = terkirim
    if (p && body.indexOf(p) !== -1) return true; // muncul sebagai pesan terkirim
    return false;
  } catch (e) { return false; }
})()
`;
}

/*
 * Skrip penanda keberadaan kolom ketik hasil kalibrasi (1.0.4).
 * Mengembalikan true hanya bila elemen kolom ketik BENAR-BENAR sudah
 * ada di DOM halaman chat. Komentar penanda "mp-probe" di dalam
 * skrip membedakannya dari skrip pengisian saat diuji headless.
 */
function probeInputScript(selector) {
  return `
(function () {
  /*mp-probe*/
  try {
    return !!document.querySelector(${JSON.stringify(selector)});
  } catch (e) { return false; }
})()
`;
}

function readLastReplyScript(selector) {
  return `
(function () {
  try {
    var nodes = null;
    try { nodes = document.querySelectorAll(${JSON.stringify(selector)}); }
    catch (e) { return ''; }
    if (!nodes || !nodes.length) return '';
    // Ambil node terakhir yang teksnya tidak kosong (mundur dari akhir).
    for (var i = nodes.length - 1; i >= 0; i--) {
      var t = '';
      try { t = (nodes[i].innerText || '').trim(); } catch (e) { t = ''; }
      if (t) return t;
    }
    return '';
  } catch (e) { return ''; }
})()
`;
}

/*
 * PEMBACA PANEN PINTAR (1.0.6) + JANGKAR PROBE & IDENTITAS NODE (1.0.7).
 *
 * Riwayat akar panen gagal, semuanya terbukti dari kode + diagnostik:
 *
 * (1.0.5 -> 1.0.6) Selector balasan kalibrasi untuk balon chat biasa
 * adalah JALUR POSISI PENUH (rantai nth-of-type dari body) yang
 * menunjuk TEPAT SATU node — balon era kalibrasi. Pembaca lama membaca
 * node itu selamanya; balasan baru adalah node sibling BARU yang tidak
 * pernah cocok dengan jalur itu, dan syarat waitReply (teks !==
 * baseline, padahal baseline dibaca dari node yang sama) tidak pernah
 * terpenuhi. Obat 1.0.6: pembaca berjangkar probe (potongan awal pesan
 * terkirim) — kasus banyak-node mencari node probe lalu kandidat
 * sesudahnya; kasus satu-node naik ke tingkat daftar pesan.
 *
 * (1.0.6 -> 1.0.7) Bukti lapangan 1.0.6 (ronde "Test" 20:36, ruang
 * Luna Maya): diagnostik bekerja persis seperti dirancang dan
 * menunjukkan akarnya — "Pemanen terakhir membaca dari halamannya:
 * "Masih di sini, aman."" di SETIAP polling sampai timeout, padahal
 * balasan baru "Oke, aman." ada di ruangan (riwayat: "test" 20:22 ->
 * "Masih di sini, aman.", lalu "Test" 20:36 -> "Oke, aman.").
 * Telusur kode membuktikan mekanismenya:
 * - Selector Luna adalah jalur posisi -> pembaca masuk jalur
 *   satu-node. Node yang ditunjuk jalur itu pada ronde ini adalah
 *   balon BASELINE itu sendiri: setiap return yang mungkin tanpa
 *   jangkar menghasilkan lastRead = teks node jangkar, dan yang
 *   terbaca memang persis teks baseline.
 * - Jangkar tidak pernah terbentuk: matchProbe 1.0.6 hanya menerima
 *   sibling yang teks ternormalisasinya PERSIS SAMA dengan probe
 *   atau DIAWALI probe; aturan "mengandung" dimatikan untuk probe
 *   < 20 karakter (probe "Test" = 4). Teks baris pesan di halaman
 *   chat BUKAN teks pesan polos (ada pembungkus pengirim/waktu —
 *   terlihat di screenshot ruangan: pemisah waktu antar grup pesan),
 *   jadi tidak ada sibling di tingkat mana pun yang sama/diawali
 *   "Test"; pendakian 8 tingkat habis tanpa jangkar dan fungsi jatuh
 *   ke return terakhir { text: anchorText, fresh: false }.
 * - waitReply mensyaratkan fresh || teks !== baseline; teks selalu
 *   === baseline (dari node yang sama) dan fresh selalu false ->
 *   mustahil diterima -> timeout 150 detik. "Oke, aman." tidak
 *   pernah terbaca sama sekali.
 * Bahaya kembar dari keluarga yang sama (semua akun malam itu punya
 * riwayat pesan uji identik berulang: "halo", "test"/"Test",
 * perkenalan persona 2x): pencocokan 1.0.6 peka huruf besar/kecil,
 * jadi probe "Test" tidak bisa berlabuh di node "test" dan
 * sebaliknya; jangkar wajib kemunculan TERAKHIR dalam urutan
 * dokumen, bukan pertama.
 *
 * Obat 1.0.7 (jalur panen saja):
 * 1. Pencocokan probe BERTINGKAT, tiap tingkat dipindai MUNDUR
 *    (kemunculan terakhir yang menang): (a) persis/diawali, peka
 *    huruf; (b) sama persis tanpa peka huruf; (c) mengandung, tanpa
 *    peka huruf. Tingkat (c) menutup kegagalan lapangan di atas:
 *    baris "Pian Test" / "Muse\nTest" tetap berlabuh, dan jangkar
 *    selalu pesan yang BARU dikirim karena ia yang paling akhir.
 * 2. Kesegaran dari IDENTITAS NODE, bukan teks saja: tiap node
 *    diberi kunci = jalur indeks anak dari akar dokumen (body).
 *    Pembacaan baseline mengembalikan nodeKey node baseline;
 *    polling meneruskannya kembali. Kandidat yang kuncinya BERBEDA
 *    dari kunci baseline adalah node baru — diterima walau teksnya
 *    identik dengan baseline; kandidat yang kuncinya SAMA dengan
 *    baseline (node baseline itu sendiri) ditolak.
 * 3. Jangkar cadangan berbasis identitas: bila probe tetap tidak
 *    berlabuh di tingkat daftar (mis. baris pemilik dan baris
 *    balasan beda tag sehingga tidak pernah satu daftar sibling),
 *    pembaca mencari sibling yang MEMUAT node baseline (kuncinya
 *    awalan dari kunci baseline) lalu mengambil node bukan-probe
 *    terakhir SESUDAHnya — posisi + identitas membuktikan ia baru.
 * 4. Diagnostik diperdalam: hasil kini memuat anchorText (teks node
 *    tempat probe berlabuh, atau node baseline pada jalur cadangan)
 *    + nodeKey kandidat; waitReply menyimpannya di diag bersama
 *    probe, dan catatan timeout di feed menyebut jangkarnya.
 * Hasil objek: { text, via, lastRead, fresh, nodeKey, anchorText }.
 * Fungsi total seperti skrip suntik lain: tidak pernah melempar.
 */
function readReplySmartScript(selector, probe, baselineKey) {
  return `
(function () {
  /*mp-harvest*/
  try {
    var norm = function (s) { return String(s == null ? '' : s).replace(/\\s+/g, ' ').trim(); };
    var probe = norm(${JSON.stringify(probe || '')});
    var probeLow = probe.toLowerCase();
    var baseKey = String(${JSON.stringify(baselineKey || '')} || '');
    var textOf = function (n) { try { return (n.innerText || '').trim(); } catch (e) { return ''; } };
    var keyOf = function (n) {
      try {
        var parts = [];
        var cur = n;
        var guard = 0;
        while (cur && cur !== document.body && guard < 60) {
          var p = cur.parentElement;
          if (!p) break;
          var idx = -1;
          for (var i = 0; i < p.children.length; i++) { if (p.children[i] === cur) { idx = i; break; } }
          if (idx < 0) break;
          parts.unshift(idx);
          cur = p;
          guard++;
        }
        return parts.join('/');
      } catch (e) { return ''; }
    };
    var mStrict = function (t) { var nt = norm(t); return !!probe && (nt === probe || nt.indexOf(probe) === 0); };
    var mEqCI = function (t) { var nt = norm(t); return !!probe && nt.toLowerCase() === probeLow; };
    var mLoose = function (t) { var nt = norm(t); return !!probe && nt.toLowerCase().indexOf(probeLow) !== -1; };
    var findAnchor = function (texts) {
      var tiers = [mStrict, mEqCI, mLoose];
      for (var k = 0; k < tiers.length; k++) {
        for (var i = texts.length - 1; i >= 0; i--) { if (texts[i] && tiers[k](texts[i])) return i; }
      }
      return -1;
    };
    var kosong = { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
    var nodes = null;
    try { nodes = document.querySelectorAll(${JSON.stringify(selector)}); }
    catch (e) { return kosong; }
    if (!nodes || !nodes.length) return kosong;
    var items = [];
    for (var i0 = 0; i0 < nodes.length; i0++) items.push(nodes[i0]);
    if (items.length > 1) {
      var texts = items.map(textOf);
      var keys = items.map(keyOf);
      var lastIdx = -1;
      for (var a = items.length - 1; a >= 0; a--) { if (texts[a]) { lastIdx = a; break; } }
      var lastText = lastIdx >= 0 ? texts[lastIdx] : '';
      var lastKey = lastIdx >= 0 ? keys[lastIdx] : '';
      if (!probe) return { text: lastText, via: 'multi', lastRead: lastText, fresh: false, nodeKey: lastKey, anchorText: '' };
      var pIdx = findAnchor(texts);
      if (pIdx < 0 && baseKey) {
        var bIdx = -1;
        for (var b0 = 0; b0 < keys.length; b0++) { if (keys[b0] === baseKey) { bIdx = b0; break; } }
        if (bIdx >= 0) {
          var rel = findAnchor(texts.slice(bIdx + 1));
          if (rel >= 0) pIdx = bIdx + 1 + rel;
          if (pIdx < 0) {
            for (var c0 = items.length - 1; c0 > bIdx; c0--) {
              if (texts[c0] && !mLoose(texts[c0])) {
                return { text: texts[c0], via: 'multi', lastRead: texts[c0], fresh: keys[c0] !== baseKey, nodeKey: keys[c0], anchorText: texts[bIdx] };
              }
            }
            return { text: lastText, via: 'multi', lastRead: lastText, fresh: false, nodeKey: lastKey, anchorText: texts[bIdx] };
          }
        }
      }
      if (pIdx >= 0) {
        for (var c = items.length - 1; c > pIdx; c--) {
          if (texts[c] && !mLoose(texts[c])) {
            return { text: texts[c], via: 'multi', lastRead: texts[c], fresh: !baseKey || keys[c] !== baseKey, nodeKey: keys[c], anchorText: texts[pIdx] };
          }
        }
        var prev = ''; var prevKey = '';
        for (var d = pIdx - 1; d >= 0; d--) { if (texts[d] && !mLoose(texts[d])) { prev = texts[d]; prevKey = keys[d]; break; } }
        return { text: prev, via: 'multi', lastRead: lastText, fresh: false, nodeKey: prevKey, anchorText: texts[pIdx] };
      }
      return { text: lastText, via: 'multi', lastRead: lastText, fresh: false, nodeKey: lastKey, anchorText: '' };
    }
    var anchor = items[0];
    var anchorText0 = textOf(anchor);
    var anchorKey = keyOf(anchor);
    if (!probe) return { text: anchorText0, via: 'single', lastRead: anchorText0, fresh: false, nodeKey: anchorKey, anchorText: '' };
    var levels = [];
    var item = anchor;
    for (var level = 0; level < 8; level++) {
      var parent = null;
      try { parent = item.parentElement; } catch (e) { parent = null; }
      if (!parent || !parent.children) break;
      var sibs = [];
      for (var s = 0; s < parent.children.length; s++) {
        if (parent.children[s].tagName === item.tagName) sibs.push(parent.children[s]);
      }
      if (sibs.length >= 2 && sibs.indexOf(item) !== -1) {
        levels.push({ sibs: sibs, idx: sibs.indexOf(item) });
      }
      item = parent;
    }
    for (var L = 0; L < levels.length; L++) {
      var lv = levels[L];
      var stexts = lv.sibs.map(textOf);
      var pI = findAnchor(stexts);
      if (pI >= 0) {
        var tail = stexts[stexts.length - 1] || '';
        for (var r = lv.sibs.length - 1; r > pI; r--) {
          var tr = stexts[r];
          if (tr && !mLoose(tr)) {
            var rk = keyOf(lv.sibs[r]);
            if (baseKey && rk === baseKey) continue;
            return { text: tr, via: 'list', lastRead: tr, fresh: true, nodeKey: rk, anchorText: stexts[pI] };
          }
        }
        return { text: anchorText0, via: 'list', lastRead: tail || anchorText0, fresh: false, nodeKey: anchorKey, anchorText: stexts[pI] };
      }
    }
    if (baseKey && levels.length) {
      var best = levels[0];
      for (var L2 = 1; L2 < levels.length; L2++) { if (levels[L2].sibs.length >= best.sibs.length) best = levels[L2]; }
      var st0 = best.sibs.map(textOf);
      var bI = -1;
      for (var q = 0; q < best.sibs.length; q++) {
        var kq = keyOf(best.sibs[q]);
        if (kq === baseKey || (kq && baseKey.indexOf(kq + '/') === 0)) { bI = q; break; }
      }
      if (bI >= 0) {
        for (var r2 = best.sibs.length - 1; r2 > bI; r2--) {
          var t2 = st0[r2];
          if (t2 && !mLoose(t2)) {
            return { text: t2, via: 'list', lastRead: t2, fresh: true, nodeKey: keyOf(best.sibs[r2]), anchorText: st0[bI] };
          }
        }
      }
    }
    return { text: anchorText0, via: 'single', lastRead: anchorText0, fresh: false, nodeKey: anchorKey, anchorText: '' };
  } catch (e) {
    return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
  }
})()
`;
}


/*
 * PENEMUAN STRUKTUR GLOBAL (1.0.9) — dipakai bersama oleh pengumpul
 * baris dan pengamat hidup. Berbentuk cuplikan string yang disisipkan
 * ke kedua skrip suntik supaya logika penemuannya SATU, tidak dobel.
 *
 * Bukti lapangan 1.0.8 (berkas diagnostik asli dari Mac pemilik:
 * panen-gagal-luna-maya-2026-12-03T14-27-11.txt, ronde Grup Produksi
 * 21:27, pesan "@Luna Maya hei"): beforeSet = 1 baris saja
 * ("Halo! Ada apa?"), baris polling terakhir = baris yang sama,
 * pengamat terpasang di "wadah daftar pesan" tapi sinyal diterima 0,
 * jangkar cadangan tidak terbentuk. Padahal halaman asli Luna berisi
 * 8+ baris. Kesimpulan TERBUKTI: pengumpul 1.0.8 — yang naik dari
 * node kalibrasi mencari wadah beranak terbanyak — hanya pernah
 * melihat SATU node: node kalibrasi itu sendiri (kasus jalur
 * satu-node; node itu terkurung sendirian di wadahnya). beforeSet ==
 * afterSet selamanya -> timeout struktural, dan uji diri ikut
 * tertipu (snapshot 1 baris dianggap "bisa dibaca", titik hijau
 * palsu).
 *
 * Obat 1.0.9: node kalibrasi TURUN peran menjadi sekadar PETUNJUK
 * TANDA TANGAN (tag + pola kelas/role node balasan) + petunjuk area.
 * Baris dikumpulkan dari SELURUH dokumen: semua elemen yang cocok
 * dengan tanda tangan itu di dalam area percakapan utama (leluhur
 * bersama node kalibrasi dan kolom ketik), diurutkan menurut posisi
 * dokumen, didedupe secara struktural (elemen yang memuat elemen
 * cocok lain dibuang — yang terdalam yang menang, jadi wadah yang
 * kebetulan berbagi tanda tangan tidak menelan baris-barisnya).
 * Pencocokan dua tingkat: kelas persis dulu; bila baris di area
 * kurang dari 2 dan node kalibrasi berkelas, longgarkan ke "berbagi
 * minimal satu token kelas" (kelas baris bisa berubah-ubah antar
 * keadaan). Hasil penemuan memuat angka diagnostik: jumlah elemen
 * cocok di seluruh dokumen vs yang terkumpul + deskripsi wadah —
 * kegagalan berikutnya menjelaskan dirinya sendiri.
 * Fungsi-fungsi ini TOTAL: kegagalan apa pun -> null / daftar kosong.
 */
const DISCOVERY_SNIPPET = `
  function mpTeks(n) {
    // Higiene 1.0.11: elemen tak-terrender (SCRIPT/STYLE/NOSCRIPT/
    // TEMPLATE) tidak punya teks pesan — innerText Chromium malah
    // mengembalikan isi mentahnya (teks skrip Next.js di berkas
    // lapangan 1.0.10). Lewati secara eksplisit.
    try {
      if (!n || n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.tagName === 'NOSCRIPT' || n.tagName === 'TEMPLATE') return '';
      return (n.innerText || '').trim();
    } catch (e) { return ''; }
  }
  function mpSig(el) {
    var cls = '';
    try { cls = typeof el.className === 'string' ? el.className.replace(/\\s+/g, ' ').trim() : ''; } catch (e) { cls = ''; }
    var role = '';
    try { role = (typeof el.getAttribute === 'function' ? (el.getAttribute('role') || '') : '') || ''; } catch (e) { role = ''; }
    return { tag: el.tagName || '', cls: cls, role: role, tokens: cls ? cls.split(' ') : [] };
  }
  function mpCocok(el, sig, tier) {
    if (!el || !el.tagName || el.tagName !== sig.tag) return false;
    var s = mpSig(el);
    if (sig.role && s.role !== sig.role) return false;
    if (!sig.cls) return true;
    if (tier === 1) return s.cls === sig.cls;
    if (!s.tokens.length) return false;
    for (var i = 0; i < s.tokens.length; i++) { if (sig.tokens.indexOf(s.tokens[i]) !== -1) return true; }
    return false;
  }
  function mpKumpul(scope, sig, tier) {
    var all = [];
    if (!scope) return all;
    var stack = [scope];
    while (stack.length) {
      var el = stack.pop();
      if (!el || !el.tagName) continue;
      if (mpCocok(el, sig, tier)) all.push(el);
      var ch = null;
      try { ch = el.children; } catch (e) { ch = null; }
      if (ch) { for (var i = ch.length - 1; i >= 0; i--) stack.push(ch[i]); }
    }
    return all;
  }
  function mpLeluhur(a, b) {
    var c = b ? b.parentElement : null;
    var g = 0;
    while (c && g < 300) { if (c === a) return true; c = c.parentElement; g++; }
    return false;
  }
  function mpTerdalam(list) {
    return list.filter(function (el) {
      for (var i = 0; i < list.length; i++) { if (list[i] !== el && mpLeluhur(el, list[i])) return false; }
      return true;
    });
  }
  function mpDesc(el) {
    if (!el) return '';
    var s = mpSig(el);
    var n = 0;
    try { n = el.children ? el.children.length : 0; } catch (e) { n = 0; }
    return s.tag + (s.cls ? '.' + s.cls.split(' ').join('.') : '') + ' (' + n + ' anak)';
  }
  function mpDiscover(replySel, inputSel) {
    var nodes = null;
    try { nodes = document.querySelectorAll(replySel); } catch (e) { return null; }
    if (!nodes || !nodes.length) return null;
    var ref = null;
    for (var i = nodes.length - 1; i >= 0; i--) { if (mpTeks(nodes[i])) { ref = nodes[i]; break; } }
    if (!ref) ref = nodes[nodes.length - 1];
    var sig = mpSig(ref);
    var root = ref;
    var g0 = 0;
    while (root.parentElement && g0 < 300) { root = root.parentElement; g0++; }
    var inputEl = null;
    try { if (inputSel && typeof document.querySelector === 'function') inputEl = document.querySelector(inputSel); } catch (e) { inputEl = null; }
    var area = root;
    if (inputEl) {
      var anc = [];
      var c = ref; var g1 = 0;
      while (c && g1 < 300) { anc.push(c); c = c.parentElement; g1++; }
      var c2 = inputEl; var g2 = 0;
      while (c2 && g2 < 300) { if (anc.indexOf(c2) !== -1) { area = c2; break; } c2 = c2.parentElement; g2++; }
    }
    var tier = 1;
    var total = mpTerdalam(mpKumpul(root, sig, 1));
    var inArea = mpTerdalam(mpKumpul(area, sig, 1));
    if (sig.cls && inArea.length < 2) {
      var total2 = mpTerdalam(mpKumpul(root, sig, 2));
      var inArea2 = mpTerdalam(mpKumpul(area, sig, 2));
      if (inArea2.length > inArea.length) { total = total2; inArea = inArea2; tier = 2; }
    }
    var listEl = null;
    if (inArea.length) {
      var cur = inArea[inArea.length - 1];
      var g3 = 0;
      while (cur && g3 < 12) {
        var p = null;
        try { p = cur.parentElement; } catch (e) { p = null; }
        if (!p) break;
        var hit = 0;
        for (var j = 0; j < inArea.length; j++) { if (inArea[j] === p || mpLeluhur(p, inArea[j])) hit++; }
        if (hit >= 2) { listEl = p; break; }
        cur = p; g3++;
      }
      if (!listEl) listEl = area;
    }
    return {
      ref: ref, sig: sig, tier: tier,
      total: total.length, areaEls: inArea,
      areaDesc: mpDesc(area), listDesc: mpDesc(listEl), listEl: listEl,
      sigDesc: sig.tag + (sig.cls ? '.' + sig.cls.split(' ').join('.') : '') + (sig.role ? '[role=' + sig.role + ']' : '') + (tier === 2 ? ' (token bersama)' : ' (persis)')
    };
  }
`;

/*
 * PENGUMPUL BARIS PESAN (1.0.8; diganti global 1.0.9) — bahan bakar
 * strategi beda-himpunan. Hanya MENGUMPUL teks baris pesan yang
 * terlihat memakai penemuan global bertanda tangan (lihat
 * DISCOVERY_SNIPPET): node kalibrasi hanya petunjuk tanda tangan,
 * BUKAN sumber baris. Keputusan diambil di host oleh
 * Relay.evaluateRows (beda-himpunan multiset atas teks
 * ternormalisasi), yang bisa diuji headless tanpa DOM.
 * Hasil: { rows, sigTotal, sigArea, areaDesc, sigDesc, listDesc }
 * atau null bila penemuan gagal total (selector tidak menemukan
 * node kalibrasi / skrip gagal) — host membedakannya dari halaman
 * yang sah tapi kosong (rows = []). Fungsi total: tidak melempar.
 */
function collectRowsScript(selector, inputSelector) {
  return `
(function () {
  /*mp-rows*/
  try {
    ${DISCOVERY_SNIPPET}
    var d = mpDiscover(${JSON.stringify(selector)}, ${JSON.stringify(inputSelector || '')});
    if (!d) return null;
    var rows = [];
    for (var i = 0; i < d.areaEls.length; i++) { var t = mpTeks(d.areaEls[i]); if (t) rows.push(t); }
    return { rows: rows, sigTotal: d.total, sigArea: d.areaEls.length, areaDesc: d.areaDesc, sigDesc: d.sigDesc, listDesc: d.listDesc };
  } catch (e) { return null; }
})()
`;
}

/*
 * KOLEKTOR CADANGAN PINDAI-LUAS (1.0.10) — tingkat kedua rantai
 * kolektor snapshotRows. Bukti lapangan 1.0.9: penemuan tanda tangan
 * menemukan 0 baris di halaman asli (kelima titik uji diri MERAH) —
 * kelas struktural balasan di halaman asli rupanya tidak stabil
 * untuk dicocokkan, jadi kolektor yang hanya percaya tanda tangan
 * bisa buta total. Pindai-luas tidak menebak kelas sama sekali:
 * calon wadah = para leluhur kolom ketik DAN leluhur node kalibrasi
 * (daftar pesan adalah leluhur node balasan; kolom chat bersama
 * adalah leluhur keduanya); wadah terpilih = yang anak elemennya
 * paling banyak berteks (daftar pesan mengalahkan composer dan
 * pembungkusnya); baris = teks anak-anak elemen wadah itu, urut
 * dokumen, maks 200. Tanpa kedua jangkar, telusur dangkal dari body.
 * Baris sampah yang stabil (pemisah tanggal, header) tidak
 * berbahaya: ia masuk beforeSet juga, jadi beda-himpunan tidak
 * pernah menjadikannya kandidat. Fungsi total: gagal -> null.
 */
function collectRowsWideScript(inputSelector, replySelector) {
  return `
(function () {
  /*mp-wide*/
  try {
    // HIGIENE PINDAI-LUAS (1.0.11) — bukti lapangan 1.0.10 (Ariel +
    // Mika): pindai-luas jatuh ke wadah BODY dan mengumpulkan 18
    // "baris" berisi teks skrip Next.js (self.__next_f.push,
    // $RC("B:2","S:2"), TURBOPACK) + teks daftar obrolan sidebar,
    // karena teks diambil dari innerText elemen SCRIPT (Chromium
    // mengembalikan isi mentah elemen tak-terrender) dan BODY
    // diterima sebagai wadah. Kini: (1) hanya teks TERLIHAT —
    // elemen SCRIPT/STYLE/NOSCRIPT/TEMPLATE dilewati eksplisit;
    // (2) BODY/HTML utuh TIDAK SAH sebagai wadah percakapan —
    // ditolak dan dilaporkan lewat field ditolak, supaya host
    // mencatatnya sebagai "percakapan tidak terbuka", bukan panen
    // sampah sehalaman.
    var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1 };
    var teks = function (n) {
      try {
        if (!n || SKIP[n.tagName]) return '';
        return (n.innerText || '').trim();
      } catch (e) { return ''; }
    };
    var skorAnak = function (el) {
      var n = 0;
      try { for (var i = 0; i < el.children.length; i++) { if (teks(el.children[i])) n++; } } catch (e) { /* abaikan */ }
      return n;
    };
    var kandidat = [];
    var tambahLeluhur = function (el) {
      var c = el ? el.parentElement : null;
      var g = 0;
      while (c && g < 40) { if (kandidat.indexOf(c) === -1) kandidat.push(c); c = c.parentElement; g++; }
    };
    var inputSel = ${JSON.stringify(inputSelector || '')};
    var replySel = ${JSON.stringify(replySelector || '')};
    var inputEl = null;
    try { inputEl = inputSel ? document.querySelector(inputSel) : null; } catch (e) { inputEl = null; }
    tambahLeluhur(inputEl);
    var replyNodes = null;
    try { replyNodes = replySel ? document.querySelectorAll(replySel) : null; } catch (e) { replyNodes = null; }
    if (replyNodes && replyNodes.length) tambahLeluhur(replyNodes[replyNodes.length - 1]);
    if (!kandidat.length && document.body) {
      var antri = [document.body];
      var dalam = 0;
      while (antri.length && dalam < 4) {
        var lapis = [];
        for (var q = 0; q < antri.length; q++) {
          kandidat.push(antri[q]);
          var ch = null;
          try { ch = antri[q].children; } catch (e) { ch = null; }
          if (ch) { for (var j = 0; j < ch.length; j++) lapis.push(ch[j]); }
        }
        antri = lapis; dalam++;
      }
    }
    var best = null;
    var bestSkor = 1; // wadah wajib punya >= 2 anak berteks
    for (var k = 0; k < kandidat.length; k++) {
      var s = skorAnak(kandidat[k]);
      if (s > bestSkor) { bestSkor = s; best = kandidat[k]; }
    }
    if (!best) return { rows: [], wadah: '' };
    if (best === document.body || best === document.documentElement) {
      // Wadah selevel BODY = halaman daftar/home, bukan percakapan
      // terbuka (kasus Ariel + Mika di berkas 1.0.10). Tolak keras:
      // mengembalikan baris sehalaman hanya akan mengotori
      // beforeSet dan menelan teks skrip sebagai "pesan".
      var clsB = '';
      try { clsB = typeof best.className === 'string' ? best.className.replace(/\\s+/g, ' ').trim() : ''; } catch (e) { clsB = ''; }
      var anakB = 0;
      try { anakB = best.children.length; } catch (e) { anakB = 0; }
      return { rows: [], wadah: (best.tagName || 'BODY') + (clsB ? '.' + clsB.split(' ').join('.') : '') + ' (' + anakB + ' anak)', ditolak: 'body' };
    }
    var rows = [];
    for (var i2 = 0; i2 < best.children.length && rows.length < 200; i2++) {
      var t = teks(best.children[i2]);
      if (t) rows.push(t);
    }
    var cls = '';
    try { cls = typeof best.className === 'string' ? best.className.replace(/\\s+/g, ' ').trim() : ''; } catch (e) { cls = ''; }
    var anak = 0;
    try { anak = best.children.length; } catch (e) { anak = 0; }
    return { rows: rows, wadah: (best.tagName || '?') + (cls ? '.' + cls.split(' ').join('.') : '') + ' (' + anak + ' anak)' };
  } catch (e) { return null; }
})()
`;
}

/*
 * DAFTAR PESAN SEJATI DARI KOLOM KETIK (1.0.12) — cuplikan bersama
 * kolektor daftar (collectRowsFromListScript) dan pengamat hidup.
 * WAJIB didahului DISCOVERY_SNIPPET (memakai mpTeks + mpDesc).
 *
 * Bukti lapangan 1.0.11 (kelima berkas panen-gagal 22:54): kolektor
 * lama tidak pernah tahu daftar pesan yang SEJATI itu yang mana.
 * Luna: area tanda tangan menyempit ke wadah SATU pesan
 * (DIV.mb-6, 3 anak) — balasan baru di wadah saudara tidak akan
 * pernah terlihat dari sana. Empat akun lain: pindai-luas memilih
 * wadah AKAR tata-letak (DIV.relative.flex.h-full.overflow-hidden)
 * yang "baris"-nya cuma teks sidebar tergabung + placeholder kolom
 * ketik, karena halaman mereka layar awal tanpa daftar pesan
 * terbuka. Akarnya satu: daftar pesan ditebak dari tanda tangan /
 * skor anak, bukan diturunkan dari struktur percakapan itu sendiri.
 *
 * Obat 1.0.12: daftar pesan DITURUNKAN dari kolom ketik kalibrasi.
 * Di UI chat mana pun, kolom ketik dan daftar pesan adalah saudara
 * di bawah kolom percakapan yang sama: naik dari kolom ketik,
 * periksa anak-anak tiap leluhur; daftar pesan = anak leluhur
 * (bukan cabang composer) yang subpohonnya paling banyak memuat
 * simpul berteks — dan ia TIDAK memuat kolom ketik. Baris = wadah-
 * wadah pesan (anak elemen daftar itu), teksnya diambil SEGAR
 * setiap panggilan dari daftar yang sama. Wadah selevel BODY/HTML
 * ditolak (itu layar daftar/home, bukan percakapan). Fungsi total:
 * gagal -> null.
 *
 * KOREKSI 1.0.16 — bukti lapangan 1.0.15 (ronde Grup Produksi
 * 2026-12-04 01:14–01:17: panen 0 dari 5, bacaan terakhir
 * "Kirim pesan" / gumpalan daftar obrolan; screenshot ruang Luna
 * 01:19 membuktikan percakapannya TERBUKA dan balesannya ADA di
 * chat yang benar) + berkas lapangan 1.0.12 (daftar pesan=1 baris
 * lalu pindai-luas memilih wadah akar yang barisnya gumpalan
 * sidebar + "Kirim pesan"). Dua cacat turunan 1.0.12 di sini:
 * (1) `if (best) break` berhenti di tingkat leluhur PERTAMA yang
 * punya saudara berteks — saudara tingkat composer (petunjuk di
 * bawah kolom ketik) menang duluan dan daftar pesan asli tidak
 * pernah diperiksa; (2) peringkatnya hanya jumlah simpul berteks,
 * jadi wadah akar/sidebar bisa mengalahkan daftar pesan.
 * Obatnya: pindai SEMUA tingkat leluhur, peringkat = memuat node
 * balasan kalibrasi dulu, lalu BISA-SCROLL (daftar pesan adalah
 * region scrollable di tampilan percakapan), lalu tingkat terdekat
 * dari kolom ketik, lalu jumlah simpul berteks; saudara berteks
 * tunggal tanpa node balasan ditolak. Baris kini melewati higiene
 * (placeholder kolom ketik + teks daftar obrolan/sidebar + pola
 * kode dibuang dengan alasan tercatat) dan pembungkus grup pesan
 * dipecah satu tingkat supaya satu baris = satu pesan, bukan
 * gabungan. Penurunan mengembalikan daftar kandidat + baris yang
 * dibuang untuk dump struktur DOM di diagnostik.
 */
const LIST_SNIPPET = `
  function mpListFromInput(inputSel, replySel) {
    var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1 };
    var inputEl = null;
    try { inputEl = (inputSel && typeof document.querySelector === 'function') ? document.querySelector(inputSel) : null; } catch (e) { inputEl = null; }
    if (!inputEl) return null;
    var replyEl = null;
    try { replyEl = (replySel && typeof document.querySelector === 'function') ? document.querySelector(replySel) : null; } catch (e) { replyEl = null; }
    var memuat = function (wadah, el) {
      var c = el ? el.parentElement : null;
      var g = 0;
      while (c && g < 300) { if (c === wadah) return true; c = c.parentElement; g++; }
      return false;
    };
    var skorSub = function (akar) {
      var skor = 0;
      var stack = [{ el: akar, dalam: 0 }];
      while (stack.length) {
        var cur = stack.pop();
        if (!cur.el || !cur.el.tagName || SKIP[cur.el.tagName]) continue;
        if (cur.dalam > 0 && mpTeks(cur.el)) skor += 1;
        if (cur.dalam >= 5) continue;
        var ch = null;
        try { ch = cur.el.children; } catch (e) { ch = null; }
        if (ch) { for (var i = 0; i < ch.length; i++) stack.push({ el: ch[i], dalam: cur.dalam + 1 }); }
      }
      return skor;
    };
    var cands = [];
    var anc = inputEl.parentElement;
    var level = 0;
    while (anc && level < 25) {
      if (anc === document.body || anc === document.documentElement) break;
      var anak = null;
      try { anak = anc.children; } catch (e) { anak = null; }
      if (anak) {
        for (var i = 0; i < anak.length; i++) {
          var C = anak[i];
          if (!C || !C.tagName || SKIP[C.tagName]) continue;
          if (C === inputEl || memuat(C, inputEl)) continue; // cabang composer, bukan daftar
          if (!mpTeks(C)) continue;
          var bisaScroll = false;
          try { bisaScroll = (C.scrollHeight || 0) > (C.clientHeight || 0) + 8; } catch (e) { bisaScroll = false; }
          var adaBalasan = false;
          if (replyEl) { try { adaBalasan = (C === replyEl) || memuat(C, replyEl); } catch (e) { adaBalasan = false; } }
          cands.push({ el: C, desc: mpDesc(C), bisaScroll: bisaScroll, adaBalasan: adaBalasan, teks: skorSub(C), level: level });
        }
      }
      anc = anc.parentElement;
      level++;
    }
    if (!cands.length) return null;
    cands.sort(function (a, b) {
      if (a.adaBalasan !== b.adaBalasan) return a.adaBalasan ? -1 : 1;
      if (a.bisaScroll !== b.bisaScroll) return a.bisaScroll ? -1 : 1;
      if (a.level !== b.level) return a.level - b.level;
      return b.teks - a.teks;
    });
    var best = cands[0];
    // Penjaga: saudara berteks tunggal (petunjuk composer, label)
    // tanpa node balasan tidak boleh menang — daftar pesan asli
    // selalu memuat >= 2 simpul berteks.
    if (!best.adaBalasan && best.teks < 2) return null;
    var daftar = cands.map(function (c) {
      return { desc: c.desc, bisaScroll: c.bisaScroll, adaBalasan: c.adaBalasan, teks: c.teks, level: c.level, terpilih: c === best };
    });
    return { listEl: best.el, listDesc: best.desc, cara: 'daftar diturunkan dari kolom ketik kalibrasi (pindai semua tingkat, peringkat: node balasan > bisa-scroll > terdekat)', candidates: daftar };
  }
  function mpBarisSampah(t) {
    // Higiene baris (1.0.16) — cerminan validator host
    // plausibleReason: baris-baris ini BUKAN balasan chat.
    var s = String(t == null ? '' : t).replace(/\\s+/g, ' ').trim();
    if (!s) return 'teks kosong';
    var low = s.toLowerCase();
    if (low === 'kirim pesan' || low === 'tulis pesan') return 'placeholder kolom ketik (bukan balasan)';
    if (/buka obrolan/i.test(s) || /obrolan belum dibaca/i.test(s) || /pesan (pengguna|asisten):/i.test(s) || /^undang /i.test(s)) return 'teks daftar obrolan/sidebar (bukan balasan)';
    if (/__next_f|\\$RC\\(|\\$RS\\(|TURBOPACK|window\\.__/.test(s)) return 'mengandung pola kode skrip halaman (bukan baris pesan)';
    return '';
  }
  function mpPecahGrup(anak) {
    // Anak daftar bisa berupa PEMBUNGKUS GRUP (mis. grup per hari)
    // yang menelan beberapa pesan sekaligus: teksnya gabungan semua
    // pesan di dalamnya. Pecah satu tingkat HANYA bila ia punya
    // >= 2 anak yang masing-masing PEMBUNGKUS pesan (punya anak
    // elemen berteks sendiri) — balon satu pesan berparagraf ganda
    // (DIV > [P, P]) TIDAK dipecah: anaknya daun teks, bukan
    // pembungkus, jadi balon itu tetap satu baris utuh. Tanpa
    // pembeda ini panen hanya mengambil paragraf terakhir pesan.
    var isi = [];
    try {
      var ch = anak.children;
      if (ch) {
        for (var i = 0; i < ch.length; i++) {
          var t = mpTeks(ch[i]);
          if (!t || t.length < 3) continue;
          var pembungkus = false;
          try {
            var gc = ch[i].children;
            if (gc) { for (var k = 0; k < gc.length; k++) { if (mpTeks(gc[k])) { pembungkus = true; break; } } }
          } catch (e) { pembungkus = false; }
          if (pembungkus) isi.push(ch[i]);
        }
      }
    } catch (e) { isi = []; }
    if (isi.length >= 2) return isi;
    return [anak];
  }
  function mpCollectList(inputSel, replySel) {
    var d = mpListFromInput(inputSel, replySel);
    if (!d) return null;
    var rows = [];
    var dibuang = [];
    var anak = null;
    try { anak = d.listEl.children; } catch (e) { anak = null; }
    if (anak) {
      for (var i = 0; i < anak.length && rows.length < 200; i++) {
        var bagian = mpPecahGrup(anak[i]);
        for (var j = 0; j < bagian.length && rows.length < 200; j++) {
          var t = mpTeks(bagian[j]);
          if (!t) continue;
          var alasan = mpBarisSampah(t);
          if (alasan) { dibuang.push({ teks: t.slice(0, 120), alasan: alasan }); continue; }
          rows.push(t);
        }
      }
    }
    if (!rows.length) {
      var tunggal = mpTeks(d.listEl);
      if (tunggal) {
        var alasanT = mpBarisSampah(tunggal);
        if (alasanT) dibuang.push({ teks: tunggal.slice(0, 120), alasan: alasanT });
        else rows.push(tunggal);
      }
    }
    return { rows: rows, listDesc: d.listDesc, cara: d.cara, candidates: d.candidates, dropped: dibuang };
  }
`;

/*
 * KOLEKTOR DAFTAR PESAN SEJATI (1.0.12) — tingkat kedua rantai
 * snapshotRows, di atas pindai-luas. Mengumpulkan baris dari daftar
 * pesan yang diturunkan dari kolom ketik kalibrasi (LIST_SNIPPET):
 * baris = wadah-wadah pesan di dalam daftar itu, diambil segar
 * tiap panggilan. Hasil: { rows, listDesc, cara } atau null bila
 * kolom ketik / daftar tidak ditemukan. Fungsi total.
 */
function collectRowsFromListScript(inputSelector, replySelector) {
  return `
(function () {
  /*mp-list*/
  try {
    ${DISCOVERY_SNIPPET}
    ${LIST_SNIPPET}
    return mpCollectList(${JSON.stringify(inputSelector || '')}, ${JSON.stringify(replySelector || '')});
  } catch (e) { return null; }
})()
`;
}

/*
 * PEMBUKA PERCAKAPAN DARI DAFTAR OBROLAN (1.0.11) — pemulihan
 * "percakapan tidak terbuka".
 *
 * Bukti lapangan 1.0.10 (berkas Ariel + Mika): halaman webview
 * mereka adalah halaman DAFTAR/home situs Muse ("Obrolan …
 * Undang Ariel Tatum 2 Des, 18.09 Pesan pengguna: …"), BUKAN
 * percakapan relay — webview dibuat dari URL akar dan percakapan
 * kalibrasinya tidak pernah dibuka kembali sesi itu (atau muat
 * ulang pemanasan mengembalikannya ke daftar). Kolom ketik tidak
 * ada, tanda tangan balasan tidak ketemu, dan kolektor jatuh ke
 * sampah sehalaman. Skrip ini mengklik entri daftar obrolan yang
 * paling mungkin adalah percakapan kalibrasi:
 * - tingkat 1: entri yang teksnya memuat salah satu PETUNJUK
 *   (potongan awal pesan persona / nama anggota — pratinjau daftar
 *   obrolan menampilkan potongan percakapan itu);
 * - tingkat 2: entri yang memuat penanda pratinjau percakapan
 *   ("Pesan pengguna:" — terlihat persis di berkas lapangan).
 * Kandidat dibatasi elemen yang wajar diklik (a/button/li/role
 * interaktif), teks ringkas (baris daftar, bukan wadah raksasa),
 * dan elemen skrip dilewati. Fungsi total: gagal -> { ok:false }.
 */
function openConversationScript(hints) {
  return `
(function () {
  /*mp-openchat*/
  try {
    var norm = function (s) { return String(s == null ? '' : s).replace(/\\s+/g, ' ').trim().toLowerCase(); };
    var hints = ${JSON.stringify(Array.isArray(hints) ? hints : [])}.map(norm).filter(function (h) { return h.length >= 4; });
    var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1 };
    var teks = function (n) { try { return (n.innerText || '').trim(); } catch (e) { return ''; } };
    var semua = [];
    try { semua = document.querySelectorAll('a, button, li, [role="listitem"], [role="link"], [role="button"], [role="option"]'); } catch (e) { semua = []; }
    var kandidat = [];
    for (var i = 0; i < semua.length; i++) {
      var el = semua[i];
      if (!el || !el.tagName || SKIP[el.tagName]) continue;
      var t = teks(el);
      if (!t || t.length > 400) continue;
      kandidat.push({ el: el, teks: norm(t) });
    }
    var klik = function (el) {
      var c = el;
      for (var d = 0; d < 4 && c; d++) {
        try { c.click(); return true; } catch (e) { c = c.parentElement; }
      }
      return false;
    };
    for (var h = 0; h < hints.length; h++) {
      for (var k = 0; k < kandidat.length; k++) {
        if (kandidat[k].teks.indexOf(hints[h]) !== -1) {
          if (klik(kandidat[k].el)) return { ok: true, cara: 'petunjuk', cocok: hints[h].slice(0, 40) };
        }
      }
    }
    for (var k2 = 0; k2 < kandidat.length; k2++) {
      if (kandidat[k2].teks.indexOf('pesan pengguna') !== -1) {
        if (klik(kandidat[k2].el)) return { ok: true, cara: 'pratinjau', cocok: '' };
      }
    }
    return { ok: false, kandidat: kandidat.length };
  } catch (e) {
    return { ok: false, error: 'Skrip buka percakapan gagal (' + (e && e.message ? e.message : String(e)) + ').' };
  }
})()
`;
}

/*
 * JUDUL PERCAKAPAN DARI DAFTAR OBROLAN (1.0.14) — bahan bidang
 * title sidik jari saat penangkapan. Membaca entri daftar
 * obrolan yang sedang terpilih/aktif (aria-current /
 * aria-selected / kelas aktif) dan mengembalikan baris
 * pertamanya; cadangan terakhir = document.title bila bukan
 * judul generik situs. Judul hanya PETUNJUK (membuka kembali
 * percakapan + label status) — bukan bukti identitas; bukti
 * identitasnya tetap anchorText di daftar pesan. Fungsi total:
 * gagal -> ''.
 */
function conversationTitleScript() {
  return `
(function () {
  /*mp-title*/
  try {
    var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1 };
    var teks = function (n) { try { return (n.innerText || '').trim(); } catch (e) { return ''; } };
    var semua = [];
    try { semua = document.querySelectorAll('a, li, [role="listitem"], [role="option"], [role="link"]'); } catch (e) { semua = []; }
    for (var i = 0; i < semua.length; i++) {
      var el = semua[i];
      if (!el || !el.tagName || SKIP[el.tagName]) continue;
      var aktif = false;
      try {
        aktif = el.getAttribute('aria-current') != null || el.getAttribute('aria-selected') === 'true' ||
          (typeof el.className === 'string' && /(^|\\s)(active|selected|current)(\\s|$)/i.test(el.className));
      } catch (e) { aktif = false; }
      if (!aktif) continue;
      var t = teks(el).split('\\n')[0].trim();
      if (t) return t.slice(0, 80);
    }
    var dt = '';
    try { dt = String(document.title || '').trim(); } catch (e) { dt = ''; }
    if (dt && !/^(muse|home|beranda)$/i.test(dt)) return dt.slice(0, 80);
    return '';
  } catch (e) { return ''; }
})()
`;
}

/*
 * PENGAMAT HIDUP (1.0.8; wadah dari penemuan global 1.0.9) —
 * MutationObserver sebagai PEMICU panen.
 *
 * Polling buta membuat balasan yang sudah tampil tetap menunggu
 * siklus berikutnya. Skrip ini memasang MutationObserver di wadah
 * daftar pesan halaman anggota — sejak 1.0.9 wadah itu adalah wadah
 * daftar yang ditemukan PENEMUAN GLOBAL (DISCOVERY_SNIPPET: leluhur
 * pertama baris terakhir yang memuat >= 2 baris bertanda tangan
 * sama), BUKAN lagi pendakian dari node kalibrasi (yang pada bukti
 * lapangan 1.0.8 mengawasi wadah jebakan berisi satu node — sinyal
 * diterima 0 selamanya). Cadangan terakhir = seluruh body. Setiap
 * perubahan DOM yang lolos debounce 120 ms menaikkan penghitung di
 * window.__mpPanen dan meneriakkan "MP-SINYAL-PANEN <n>" lewat
 * console.log — jembatan yang tersedia di webview: host mendengar
 * event 'console-message' pada elemen webview (didaftarkan sekali
 * di ensureWebview, app.js) dan memanggil Relay.noteSignal(webview),
 * yang membangunkan waitReply SAAT ITU JUGA untuk menjalankan cek
 * beda-himpunan. Target: balasan diteruskan ke grup ±1 detik sesudah
 * selesai dirender halaman. Pemasangan idempoten per halaman
 * (navigasi/reload menghapusnya; waitReply memasang ulang di awal
 * setiap penungguan). Polling lambat di waitReply tetap ada sebagai
 * jaring pengaman dan status pemasangan pengamat tercatat di
 * diagnostik panen.
 * Fungsi total: kegagalan -> { ok:false, error }.
 */
function installObserverScript(selector, inputSelector) {
  return `
(function () {
  /*mp-observer*/
  try {
    if (window.__mpPanen && window.__mpPanen.installed) {
      return { ok: true, watched: window.__mpPanen.watched || 'wadah pesan', already: true };
    }
    var target = null;
    var watched = '';
    try {
      ${DISCOVERY_SNIPPET}
      ${LIST_SNIPPET}
      // 1.0.12: wadah yang diawasi pertama-tama adalah DAFTAR
      // PESAN SEJATI dari kolom ketik kalibrasi — daftar yang sama
      // yang dipanen kolektor daftar. Penemuan tanda tangan hanya
      // cadangan (kasus Luna 1.0.11: wadahnya menyempit ke satu
      // pesan sehingga mutasi balasan saudara tidak pernah memicu).
      var dl = mpListFromInput(${JSON.stringify(inputSelector || '')}, ${JSON.stringify(selector || '')});
      if (dl && dl.listEl) { target = dl.listEl; watched = dl.listDesc || 'daftar pesan'; }
      if (!target) {
        var d = mpDiscover(${JSON.stringify(selector)}, ${JSON.stringify(inputSelector || '')});
        if (d && d.listEl) { target = d.listEl; watched = d.listDesc || 'wadah daftar pesan'; }
      }
    } catch (e) { target = null; }
    if (!target) { target = document.body || null; watched = 'seluruh halaman (cadangan)'; }
    if (!target || typeof MutationObserver !== 'function') {
      return { ok: false, error: 'MutationObserver tidak tersedia di halaman ini.' };
    }
    var st = { installed: true, watched: watched, signals: 0, lastAt: 0 };
    window.__mpPanen = st;
    var timer = null;
    var obs = new MutationObserver(function () {
      if (timer) return;
      timer = setTimeout(function () {
        timer = null;
        st.signals += 1;
        st.lastAt = Date.now();
        try { console.log('MP-SINYAL-PANEN ' + st.signals); } catch (e) { /* abaikan */ }
      }, 120);
    });
    obs.observe(target, { childList: true, subtree: true, characterData: true });
    st.observer = obs;
    return { ok: true, watched: watched };
  } catch (e) {
    return { ok: false, error: 'Pengamat gagal dipasang (' + (e && e.message ? e.message : String(e)) + ').' };
  }
})()
`;
}

/*
 * DETEKSI VOICE NOTE (1.0.5) — akar "tidak terpanen" yang sebenarnya.
 *
 * Bukti lapangan: akun Mika Tambayong diketahui menjawab pakai VOICE
 * NOTE (akun Muse baru, bawaan suara aktif). Pada ronde "Halo semua"
 * (1.0.4, 20:01) dia dicatat "belum menjawab — tidak terpanen dalam
 * batas waktu", padahal besar kemungkinan dia SUDAH menjawab, hanya
 * saja balasannya berupa SUARA: tidak ada balasan teks untuk dipanen,
 * dan satu-satunya teks di balonnya adalah durasi ("0:00") yang oleh
 * validasi panen 1.0.4 memang ditolak. Mencatatnya "belum menjawab"
 * itu tidak jujur — yang benar: "menjawab dengan voice note".
 *
 * Bukti lapangan lanjutan (20:06) mempertajam tanda tangannya:
 * percakapan relay Mika memang percakapan SUARA — pas relay
 * mengantar "@mika", balasan Muse-nya muncul sebagai BAR AUDIO
 * BERGELOMBANG dengan durasi (0:09) + ikon tong sampah/berhenti/
 * kirim DI AREA COMPOSER, bukan balon teks di daftar pesan. Dan
 * chat manual pemilik di akun yang SAMA adalah chat teks dengan
 * balasan teks — jadi pembeda teks vs suara ada di level
 * PERCAKAPANNYA, bukan akunnya. Balasan suara bisa jadi TIDAK
 * berbentuk balon yang cocok dengan selector balasan kalibrasi
 * sama sekali, jadi deteksi tidak boleh berhenti di balon.
 *
 * Klasifikasi skrip ini (balon dulu, lalu tanda level halaman):
 * - 'voice' dari BALON terakhir: memuat penanda audio — elemen
 *   <audio>, data-testid/aria-label menyebut audio/voice, tombol
 *   putar (aria-label play/putar), ATAU teks balon HANYA pola
 *   durasi (0:09) DAN di dalamnya ada tombol/svg/slider pemutar;
 * - 'voice' dari LEVEL HALAMAN: ada elemen audio/waveform di
 *   halaman, ATAU area composer berupa BAR PEREKAM — elemen hasil
 *   kalibrasi kolom ketik BUKAN textarea/input/contenteditable
 *   (di percakapan suara ia menunjuk bar perekam atau tidak ada)
 *   DAN ada tombol berhenti/hapus rekaman. Tanda halaman sengaja
 *   diperiksa SEBELUM 'text' dari balon lama: skrip ini hanya
 *   dipanggil saat TIDAK ada balasan teks baru yang terpanen, jadi
 *   tanda suara di halaman adalah penjelasan yang lebih mungkin
 *   daripada balon teks lama (baseline). Tombol "stop" sendirian
 *   TIDAK cukup (chat teks pun punya tombol stop saat Muse
 *   menjawab) — kuncinya elemen kolom ketik yang bukan kolom teks;
 * - 'text': balon terakhir berisi teks dan tidak ada tanda suara;
 * - 'none': tidak terklasifikasi.
 * Ini deteksi TERBAIK-YANG-MUNGKIN dari DOM (heuristik), bukan
 * kepastian: bentuk UI suara situs Muse bisa berubah. Hasilnya
 * hanya dipakai untuk MEMBEDAKAN catatan feed ("menjawab dengan
 * voice note" vs "belum menjawab"), tidak pernah untuk mengklaim
 * isi balasan. Fungsi total: tidak pernah melempar.
 */
function replyKindScript(selector, inputSelector) {
  return `
(function () {
  /*mp-replykind*/
  try {
    var nodes = null;
    try { nodes = document.querySelectorAll(${JSON.stringify(selector)}); }
    catch (e) { return 'none'; }
    var bubbleText = false;
    if (nodes && nodes.length) {
      for (var i = nodes.length - 1; i >= 0; i--) {
        var node = nodes[i];
        var t = '';
        try { t = (node.innerText || '').trim(); } catch (e) { t = ''; }
        var voice = false;
        try {
          voice = !!node.querySelector('audio, [data-testid*="audio" i], [data-testid*="voice" i], [aria-label*="voice" i], button[aria-label*="play" i], button[aria-label*="putar" i]');
          if (!voice && /^\\d{1,2}:\\d{2}(:\\d{2})?$/.test(t)) {
            voice = !!node.querySelector('button, svg, [role="slider"]');
          }
        } catch (e) { voice = false; }
        if (voice) return 'voice';
        if (t) { bubbleText = true; break; }
      }
    }
    // Fase 2 — tanda tangan percakapan suara di level halaman.
    try {
      var wave = document.querySelector('audio, [class*="waveform" i], [data-testid*="waveform" i], [data-testid*="audio" i], [class*="audio-player" i]');
      if (wave) return 'voice';
    } catch (e) { /* abaikan */ }
    try {
      var inputSel = ${JSON.stringify(inputSelector || '')};
      var inputEl = null;
      try { inputEl = inputSel ? document.querySelector(inputSel) : null; } catch (e) { inputEl = null; }
      var inputTeks = false;
      if (inputEl) {
        inputTeks = inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT' || inputEl.isContentEditable === true;
      }
      if (!inputTeks) {
        var rec = document.querySelector('button[aria-label*="stop" i], button[aria-label*="berhenti" i], button[aria-label*="delete recording" i], button[aria-label*="hapus rekaman" i], button[aria-label*="buang rekaman" i]');
        if (rec) return 'voice';
      }
    } catch (e) { /* abaikan */ }
    if (bubbleText) return 'text';
    return 'none';
  } catch (e) { return 'none'; }
})()
`;
}

/*
 * VALIDASI PANEN (1.0.4) — akar panen sampah "0:00" bukti 19:45.
 * Selector balasan hasil kalibrasi adalah jalur posisi; pada keadaan
 * halaman yang berbeda jalur yang sama bisa menunjuk elemen UI lain
 * (teks durasi media "0:00", jam, angka kecil). waitReply lama menerima
 * teks APA PUN yang berbeda dari baseline dan stabil — "0:00" lolos
 * dan dipasang sebagai "balasan terverifikasi". Kini teks panen wajib
 * masuk akal sebagai balasan chat:
 * - minimal 3 karakter sesudah dipangkas;
 * - bukan pola waktu/durasi (0:00, 12:34, 1:02:03);
 * - bukan hanya angka + tanda baca (angka UI: 0:00, 100%, 12.500).
 * Teks yang tertolak dianggap "belum ada balasan" — polling lanjut,
 * dan bila sampai batas waktu tetap tidak ada yang valid, anggota
 * dicatat "belum menjawab", bukan dipasangi sampah.
 */
/*
 * Alasan penolakan validasi panen (1.0.8): string kosong = lolos.
 * isPlausibleReply di bawah ini tingkahnya PERSIS 1.0.4 — yang baru
 * hanya alasan tekstualnya, dipakai kamera diagnostik untuk mencatat
 * KENAPA sebuah baris baru ditolak sebagai kandidat balasan.
 */
function plausibleReason(text) {
  if (typeof text !== 'string') return 'bukan teks';
  const t = text.trim();
  if (!t) return 'teks kosong';
  // SARINGAN POLA KODE (1.0.11) — bukti lapangan 1.0.10 (berkas
  // Ariel + Mika): kolektor menelan textContent elemen SCRIPT
  // halaman (flight data Next.js), jadi baris seperti
  // "$RC("B:2","S:2")" dan "self.__next_f.push(...)" lolos sebagai
  // "baris pesan" dan dibaca pembaca jangkar sebagai lastRead.
  // Baris yang memuat penanda kode skrip halaman TIDAK PERNAH
  // balasan chat — tolak di validator host, alasannya tercatat di
  // diagnostik lewat evaluateRows seperti penolakan lain.
  if (/__next_f|\$RC\(|\$RS\(|performance\.now|function\(|TURBOPACK|window\.__/.test(t)) {
    return 'mengandung pola kode skrip halaman (bukan baris pesan)';
  }
  // SARINGAN DAFTAR NAMA BERKAS (1.0.13) — bukti lapangan 1.0.12:
  // jalur Manohara "berhasil" palsu dengan kandidat = daftar nama
  // berkas panen-gagal yang ditempel pemilik di chat utamanya
  // sendiri. Teks yang didominasi nama berkas (>= 2 nama berkas
  // berekstensi dokumen/media) adalah daftar berkas / teks UI,
  // bukan balasan chat. Satu nama berkas saja tetap lolos (balasan
  // sah bisa menyebut satu berkas).
  const namaBerkas = t.match(/[\w-]+\.(?:txt|md|json|zip|png|jpe?g|webp|mp4|wav|mp3)\b/gi);
  if (namaBerkas && namaBerkas.length >= 2) {
    return 'pola daftar nama berkas (bukan baris pesan)';
  }
  // SARINGAN PLACEHOLDER + DAFTAR OBROLAN (1.0.16) — bukti lapangan
  // 1.0.15: pemanen membaca "Kirim pesan" (placeholder kolom ketik)
  // dan gumpalan teks daftar obrolan/sidebar sebagai baris — dan
  // keduanya bisa lolos sebagai "balasan". Keduanya BUKAN balasan
  // chat (cerminan guest-nya ada di mpBarisSampah, LIST_SNIPPET).
  if (/^kirim pesan$/i.test(t) || /^tulis pesan$/i.test(t)) {
    return 'placeholder kolom ketik (bukan balasan)';
  }
  if (/buka obrolan/i.test(t) || /obrolan belum dibaca/i.test(t) || /pesan (pengguna|asisten):/i.test(t) || /^undang /i.test(t)) {
    return 'teks daftar obrolan/sidebar (bukan balasan)';
  }
  if (t.length < 3) return 'kurang dari 3 karakter';
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) return 'pola waktu/durasi';
  if (/^[\d\s:.,%+\-]+$/.test(t)) return 'hanya angka/tanda baca (teks UI)';
  return '';
}

function isPlausibleReply(text) {
  return plausibleReason(text) === '';
}

/*
 * SIDIK JARI PERCAKAPAN (1.0.14) — pengganti kunci URL, dari
 * BUKTI PENENTU lapangan 1.0.13 (screenshot pemilik 2026-12-03
 * 23:43): chat relay TERBUKA PENUH di webview (isi pesan
 * terlihat) tapi URL yang terbaca tetap https://muse.ai/ —
 * situs Muse TIDAK mengubah URL saat percakapan dibuka lewat
 * klik di dalam aplikasi webnya (perutean internal SPA; URL
 * tetap akar). Kunci berbasis URL MATI sebagai diskriminator:
 * isConversationUrl 1.0.13 DIHAPUS BERSIH di versi ini, dan
 * tidak ada satu pun jalur yang menavigasi atau menilai URL
 * percakapan lagi.
 *
 * Penggantinya: SIDIK JARI percakapan — identitas struktural
 * dari ISI percakapan itu sendiri:
 * { anchorText, title, first, last, at }
 * - anchorText: teks pesan asisten yang diklik saat kalibrasi
 *   (jangkar kalibrasi — pesan itu hanya ada di percakapan
 *   relay akun ini);
 * - title: judul/penanda percakapan dari daftar obrolan, bila
 *   terbaca saat penangkapan;
 * - first/last: cuplikan baris pertama/terakhir daftar pesan
 *   saat penangkapan (petunjuk cadangan untuk membuka kembali
 *   percakapannya dari daftar obrolan).
 * Sidik jari "ketemu" HANYA bila anchorText ditemukan DI DALAM
 * daftar pesan yang sedang terbuka (baris kolektor daftar
 * pesan / tanda tangan) — teks yang sama di PRATINJAU daftar
 * obrolan TIDAK dihitung (syarat E(c)): pratinjau hanya boleh
 * dipakai sebagai petunjuk KLIK untuk membuka percakapannya,
 * sesudah itu daftar pesannya diperiksa ulang.
 */
function normalizeFpText(s) {
  return normalizeWs(s).toLowerCase();
}

/*
 * Turunkan sidik jari dari objek kalibrasi — SATU definisi untuk
 * semua pemakai (penyiapan panen ronde, status per akun,
 * waitReply). Sumber, urut prioritas: calib.fingerprint
 * (tersimpan sejak 1.0.14) lalu calib.anchorText. Bidang URL
 * warisan (calib.url) SENGAJA diabaikan total. Mengembalikan
 * null bila tidak ada jangkar yang sah (anchorText
 * ternormalisasi >= 4 karakter).
 *
 * TEMUAN BENTUK DATA (bukti lapangan 1.0.14, ronde 00:17 —
 * vonis gerbang kelima akun persis sama "belum ada sidik jari
 * percakapan"): kalibrasi yang ditulis kode kalibrasi SEMUA
 * versi (termasuk startCalibration 1.0.14 sendiri) hanya
 * menyimpan SELECTOR — { input, send, reply, at } — teks balon
 * balasan yang diklik TIDAK PERNAH ditulis ke file data.
 * Akibatnya cabang calib.anchorText di bawah ini TIDAK PERNAH
 * terisi dari kalibrasi warisan asli: fungsi ini mengembalikan
 * null untuk semua kalibrasi warisan yang sah, dan itu BENAR
 * (tidak ada teks jangkar di data untuk diturunkan). Satu-
 * satunya jalur penurunan yang nyata adalah menangkap teksnya
 * dari DOM hidup lewat selector calib.reply — itulah
 * captureFingerprint / sidikJariUntukPanen (1.0.15). Cabang
 * anchorText tetap dipertahankan untuk kalibrasi yang ditulis
 * alur kunci/kalibrasi 1.0.14+ saat penangkapannya berhasil
 * (di sana hasil.anchorText memang ikut disimpan).
 */
function fingerprintFromCalib(calib) {
  if (!calib || typeof calib !== 'object') return null;
  const ambil = (src) => {
    if (!src || typeof src !== 'object') return null;
    const anchor = typeof src.anchorText === 'string' ? normalizeWs(src.anchorText) : '';
    if (!anchor || anchor.length < 4) return null;
    return {
      anchorText: anchor,
      title: typeof src.title === 'string' ? normalizeWs(src.title) : '',
      first: typeof src.first === 'string' ? normalizeWs(src.first) : '',
      last: typeof src.last === 'string' ? normalizeWs(src.last) : '',
      at: typeof src.at === 'number' ? src.at : 0
    };
  };
  if (calib.fingerprint && typeof calib.fingerprint === 'object') {
    const dariFp = ambil(calib.fingerprint);
    if (dariFp) return dariFp;
  }
  return ambil(calib);
}

/*
 * Apakah sidik jari KETEMU di daftar baris ini? Pencocokan
 * ternormalisasi (spasi dilipat, huruf besar/kecil diabaikan):
 * baris yang MEMUAT anchorText, atau baris panjang (>= 20
 * karakter) yang termuat DI DALAM anchorText (baris daftar bisa
 * lebih pendek dari balon penuh hasil kalibrasi). Murni di host
 * — bisa diuji headless tanpa DOM.
 */
function fingerprintMatchesRows(fp, rows) {
  if (!fp || !fp.anchorText || !Array.isArray(rows)) return false;
  const anchor = normalizeFpText(fp.anchorText);
  if (anchor.length < 4) return false;
  for (let i = 0; i < rows.length; i++) {
    const row = normalizeFpText(rows[i]);
    if (!row) continue;
    if (row.indexOf(anchor) !== -1) return true;
    if (row.length >= 20 && anchor.indexOf(row) !== -1) return true;
  }
  return false;
}

/*
 * Petunjuk klik daftar obrolan dari sidik jari (+ petunjuk
 * pemanggil: potongan persona / nama anggota) — dipakai
 * openConversationScript untuk MEMBUKA percakapannya. Petunjuk
 * hanya memilih entri yang diklik; keputusan "sidik jari
 * ketemu" TIDAK PERNAH diambil dari teks entri itu.
 */
function fingerprintHints(fp, opts) {
  const out = [];
  const push = (s) => {
    const t = normalizeWs(s == null ? '' : s).slice(0, 48);
    if (t.length >= 4 && out.indexOf(t) === -1) out.push(t);
  };
  if (fp) { push(fp.title); push(fp.anchorText); push(fp.first); push(fp.last); }
  if (opts) { push(opts.hintText); push(opts.hintName); }
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* Normalisasi spasi untuk perbandingan teks kolom <-> pesan (1.0.5). */
function normalizeWs(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

/*
 * Potongan awal teks pesan (maks. 60 karakter ternormalisasi) yang
 * dipakai sebagai probe verifikasi: memastikan isi kolom sesudah
 * pengisian, dan memutuskan pesan sudah terkirim (probe tidak lagi
 * di kolom; kolom kosong kembali atau probe tampil sebagai pesan).
 */
function probeTextOf(text) {
  return normalizeWs(text).slice(0, 60);
}

/*
 * PANEN PRATINJAU DAFTAR OBROLAN (1.0.20) — penilai murni jalur B.
 *
 * Kenapa jalur ini ada (bukti lapangan, dirangkai di README
 * "Catatan versi 1.0.20"): panen 1.0.16 hanya bisa membaca DAFTAR
 * PESAN di dalam percakapan yang terbuka. Jendela anggota yang
 * parkir di halaman DAFTAR tidak memuat balon satuan sama sekali
 * (berkas Manohara 1.0.16 01:59: kolektor tanda tangan gagal,
 * daftar pesan gagal, wadah kandidat 0 — yang terbaca hanya
 * gumpalan pindai-luas berisi sidebar + daftar obrolan + "Kirim
 * pesan"), jadi beda-himpunan tidak pernah punya kandidat: gumpalan
 * itu berubah isinya tapi selalu tertelan sebagai "pesan terkirim
 * sendiri". Padahal PRATINJAU di dalam gumpalan itu HIDUP: segmen
 * "Pesan asisten: ..." berganti antar snapshot dan pengamat
 * menerima ratusan sinyal. Jalur B memanen dari permukaan yang
 * terbukti hidup itu.
 *
 * Bentuk pratinjau (dari dump kedua berkas lapangan): satu untai
 * segmen bergantian "Pesan pengguna: <teks>" / "Pesan asisten:
 * <teks>" milik percakapan teratas daftar. Pencocokan entri BUKAN
 * pakai nama anggota (terbukti gagal di 1.0.18/1.0.19: nama Ariel
 * Tatum tidak ada di daftar obrolannya sendiri) — entri yang benar
 * dikenali dari segmen "Pesan pengguna:" yang memuat teks pesan
 * yang BARUSAN dikirim ronde ini.
 */
function parsePreviewSegments(text) {
  const t = normalizeWs(text || '');
  const cuts = [];
  const re = /Pesan (pengguna|asisten):\s*/g;
  let m;
  while ((m = re.exec(t)) !== null) cuts.push({ role: m[1], start: m.index, bodyStart: re.lastIndex });
  const segs = [];
  for (let i = 0; i < cuts.length; i++) {
    const end = i + 1 < cuts.length ? cuts[i + 1].start : t.length;
    const body = t.slice(cuts[i].bodyStart, end).trim();
    if (body) segs.push({ role: cuts[i].role, text: body });
  }
  return segs;
}

/* Segmen pratinjau dari baris-baris snapshot (hanya baris yang
 * memuat penanda segmen yang diparse; urutan baris dipertahankan). */
function previewSegmentsFromRows(rows) {
  const out = [];
  (Array.isArray(rows) ? rows : []).forEach((r) => {
    if (typeof r !== 'string') return;
    if (r.indexOf('Pesan pengguna:') === -1 && r.indexOf('Pesan asisten:') === -1) return;
    parsePreviewSegments(r).forEach((s) => out.push(s));
  });
  return out;
}

/*
 * Kandidat balasan dari pratinjau (pemicu ditulis ulang 1.0.22
 * dari berkas lapangan Luna 1.0.21, 07-58-23): pemicunya adalah
 * PERUBAHAN segmen "Pesan pengguna:" pada pratinjau, dinilai
 * terhadap baseline sebelum kirim — BUKAN keberadaan segmen di
 * baseline. Dua bentuk perubahan yang diakui:
 * - kemunculan BARU segmen pengguna yang memuat teks terkirim
 *   (jumlah kemunculannya di snapshot kini MELEBIHI baseline:
 *   entri berubah memuat pesan ronde ini — baseline boleh kosong
 *   segmen asisten sama sekali, boleh juga tidak memuat teks
 *   terkirim sama sekali, seperti pratinjau beku Luna yang
 *   segmen penggunanya masih pesan lama 3 Des), atau
 * - segmen "Pesan asisten:" yang MENGIKUTI segmen pengguna cocok
 *   terakhir BERUBAH teksnya / baru muncul dibanding baseline
 *   (entri yang sama dipakai lagi: teks terkirim sama dengan
 *   ronde sebelumnya sehingga jumlah kemunculan tidak bertambah,
 *   tapi segmen sesudahnya berganti jadi balasan ronde ini).
 * Kandidat = segmen "Pesan asisten:" PERTAMA sesudah segmen
 * pengguna pemicu; segmen pengguna lain yang menyela sebelumnya
 * = belum ada balasan. kepotong: pratinjau situs memang
 * memotong di sumbernya — indikasi yang bisa dikenali host adalah
 * ujung elipsis atau panjang segmen >= 200 aksara (batas kasar;
 * teksnya tetap diposting apa adanya, flag-nya yang membuat
 * app.js menambahkan catatan jujur).
 */
function previewReplyCandidate(beforeSegs, nowSegs, sentText) {
  const before = Array.isArray(beforeSegs) ? beforeSegs : [];
  const now = Array.isArray(nowSegs) ? nowSegs : [];
  const probe = probeTextOf(sentText || '');
  const sentNorm = normalizeWs(sentText || '');
  const cocokTerkirim = (s) => !!s && s.role === 'pengguna' &&
    ((!!probe && s.text.indexOf(probe) !== -1) || (!!sentNorm && s.text.indexOf(sentNorm) !== -1));
  if (!probe && !sentNorm) return null;
  const indeksCocok = (segs) => {
    const out = [];
    segs.forEach((s, i) => { if (cocokTerkirim(s)) out.push(i); });
    return out;
  };
  // Segmen asisten pertama sesudah indeks i; segmen pengguna
  // lain yang menyela lebih dulu = belum ada balasan (null).
  const asistenSesudah = (segs, i) => {
    for (let j = i + 1; j < segs.length; j++) {
      if (segs[j].role === 'pengguna') return null;
      if (segs[j].role === 'asisten' && segs[j].text) return segs[j];
    }
    return null;
  };
  const cocokSebelum = indeksCocok(before);
  const cocokKini = indeksCocok(now);
  let jangkar = -1;
  if (cocokKini.length > cocokSebelum.length) {
    jangkar = cocokKini[cocokSebelum.length]; // kemunculan baru pertama
  } else if (cocokKini.length && cocokKini.length === cocokSebelum.length) {
    const ikutiSebelum = asistenSesudah(before, cocokSebelum[cocokSebelum.length - 1]);
    const ikutiKini = asistenSesudah(now, cocokKini[cocokKini.length - 1]);
    if (ikutiKini && (!ikutiSebelum || ikutiKini.text !== ikutiSebelum.text)) {
      jangkar = cocokKini[cocokKini.length - 1]; // entri sama, balasan berganti
    }
  }
  if (jangkar < 0) return null;
  const cand = asistenSesudah(now, jangkar);
  if (!cand) return null;
  const kepotong = cand.text.length >= 200 || /…$/.test(cand.text) || /\.\.\.$/.test(cand.text);
  return { text: cand.text, kepotong };
}

/* Tanda tangan teks pratinjau (1.0.22): baris-baris snapshot
 * yang memuat penanda segmen pratinjau, digabung apa adanya —
 * bahan pembanding "pratinjau berubah atau beku" di diag jalur
 * B (berkas Luna 1.0.21 tidak bisa membuktikan bedanya). */
function previewRowsSignature(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => typeof r === 'string' && (r.indexOf('Pesan pengguna:') !== -1 || r.indexOf('Pesan asisten:') !== -1))
    .join('\n');
}

const Relay = {
  /* Validasi isi panen (1.0.4) — diekspos untuk uji headless. */
  isPlausibleReply,

  /* Sidik jari percakapan (1.0.14) — diekspos untuk uji headless + app.js. */
  fingerprintFromCalib,
  fingerprintMatchesRows,

  /* Panen pratinjau daftar obrolan (1.0.20) — diekspos untuk uji headless. */
  parsePreviewSegments,
  previewSegmentsFromRows,
  previewReplyCandidate,
  previewRowsSignature,

  /* Menunggu satu klik kalibrasi di dalam webview; mengembalikan selector. */
  calibrateClick(webview) {
    return webview.executeJavaScript(CALIBRATE_SCRIPT);
  },

  waitReady(webview) {
    if (webview.dataset.mpReady === '1') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        webview.dataset.mpReady = '1';
        resolve();
      };
      webview.addEventListener('dom-ready', done, { once: true });
      setTimeout(done, 15000); // jangan menggantung selamanya
    });
  },

  /*
   * Pembacaan panen rinci (1.0.6, diperluas 1.0.7): menjalankan
   * pembaca pintar (readReplySmartScript) dan menormalkan hasilnya
   * menjadi { text, via, lastRead, fresh, nodeKey, anchorText }.
   * probe adalah potongan awal teks pesan yang baru dikirim (boleh
   * '' untuk bacaan baseline / pengawas personal — perilaku lama
   * dipertahankan persis). baselineNodeKey (1.0.7) adalah kunci
   * identitas node baseline dari readBaseline — dasar penilaian
   * kesegaran berbasis identitas node di dalam pembaca.
   * Hasil guest yang berupa string polos (keadaan tak terduga)
   * dibaca sebagai teks multi-node non-fresh. Error guest dibaca
   * sebagai bacaan kosong via 'error' — fungsi ini tidak melempar.
   */
  async readReplyDetailed(webview, calib, probe, baselineNodeKey) {
    try {
      const r = await webview.executeJavaScript(readReplySmartScript(calib.reply, probe || '', baselineNodeKey || ''));
      if (typeof r === 'string') return { text: r, via: 'multi', lastRead: r, fresh: false, nodeKey: '', anchorText: '' };
      if (r && typeof r.text === 'string') {
        return {
          text: r.text,
          via: typeof r.via === 'string' ? r.via : 'none',
          lastRead: typeof r.lastRead === 'string' ? r.lastRead : r.text,
          fresh: r.fresh === true,
          nodeKey: typeof r.nodeKey === 'string' ? r.nodeKey : '',
          anchorText: typeof r.anchorText === 'string' ? r.anchorText : ''
        };
      }
      return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
    } catch (err) {
      return { text: '', via: 'error', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
    }
  },

  async readLastReply(webview, calib) {
    const d = await this.readReplyDetailed(webview, calib, '');
    return d.text;
  },

  /*
   * Pembacaan BASELINE atomik (1.0.7): teks balasan terakhir PLUS
   * kunci identitas nodenya, dalam SATU panggilan — supaya ronde
   * paralel tidak saling menimpa lewat keadaan bersama. Pemanggil
   * menyimpan nodeKey dan meneruskannya ke waitReply sebagai
   * baselineNodeKey: kesegaran balasan dinilai dari identitas node,
   * bukan teks saja (balasan baru yang teksnya identik dengan
   * baseline tetap terpanen; node baseline sendiri tertolak).
   */
  async readBaseline(webview, calib) {
    const d = await this.readReplyDetailed(webview, calib, '');
    return { text: d.text, nodeKey: d.nodeKey };
  },

  /*
   * Klasifikasi balasan terakhir anggota (1.0.5): 'voice' bila balon
   * balasan terakhir berupa voice note/audio, 'text' bila berisi
   * teks, 'none' bila tidak terklasifikasi. Dipakai pemanggil saat
   * waitReply habis waktu: 'voice' berarti anggota kemungkinan SUDAH
   * menjawab tapi dengan suara — catatannya di feed harus jujur,
   * bukan "belum menjawab". Deteksi heuristik DOM (lihat
   * replyKindScript); error guest dibaca sebagai 'none'.
   */
  async probeReplyKind(webview, calib) {
    try {
      const kind = await webview.executeJavaScript(replyKindScript(calib.reply, calib.input));
      return kind === 'voice' || kind === 'text' ? kind : 'none';
    } catch (err) {
      return 'none';
    }
  },

  /*
   * Menekan Enter di kolom ketik anggota (1.0.5) — dua lapis:
   * 1) rangkaian KeyboardEvent Enter lewat skrip suntik (enterScript);
   * 2) input TEPERCAYA lewat webview.sendInputEvent (keyDown/keyUp
   *    'Enter') — event ini isTrusted=true, tidak bisa dipalsukan
   *    skrip halaman, dan didengar UI chat yang memeriksa isTrusted.
   * Keduanya ditembakkan; mana yang bekerja diputuskan verifikasi
   * (verifySent), bukan ditebak. Sesudah pesan terkirim kolom kosong,
   * jadi Enter kedua pada kolom kosong tidak mengirim apa-apa.
   * Fungsi ini tidak melempar: kegagalannya terbaca lewat verifikasi.
   */
  async pressEnter(webview, calib) {
    try { await webview.executeJavaScript(enterScript(calib.input)); } catch (e) { /* guest error: lanjut ke input tepercaya */ }
    try {
      if (webview && typeof webview.sendInputEvent === 'function') {
        webview.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
        webview.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
      }
    } catch (e) { /* webview belum ter-attach: abaikan, verifikasi yang memutuskan */ }
  },

  /* Polling verifikasi terkirim sampai true atau waktu habis. */
  async verifySent(webview, calib, probe, timeout, interval) {
    const batas = timeout || 4000;
    const jeda = interval || 400;
    const started = Date.now();
    for (;;) {
      let sent = false;
      try {
        sent = (await webview.executeJavaScript(verifySentScript(calib.input, probe))) === true;
      } catch (err) {
        sent = false; // guest belum siap: belum terbukti terkirim, polling lanjut
      }
      if (sent) return true;
      if (Date.now() - started >= batas) return false;
      await sleep(jeda);
    }
  },

  /*
   * Mengisi kolom chat anggota lalu MENGIRIMNYA (1.0.5):
   * 1. Isi kolom; isi elemen sesudah pengisian WAJIB terverifikasi
   *    memuat teks pesan (probe) — kolom yang "ok" tapi kosong/tidak
   *    cocok tidak boleh lanjut ke pengiriman.
   * 2. Jalur utama: ENTER di kolom ketik (pressEnter), lalu verifikasi
   *    terkirim dalam beberapa detik (verifySent).
   * 3. Cadangan: klik tombol kirim kalibrasi (bila titiknya ada), lalu
   *    verifikasi lagi. Kalibrasi lama 3 titik tetap kompatibel —
   *    titik tombol dipakai di sini saja, bukan jalur utama.
   * 4. Keduanya tidak terbukti mengirim -> Error dengan pesan jelas,
   *    supaya pemanggil menulis catatan gagal di feed seperti 1.0.4.
   */
  async sendMessage(webview, calib, text, options) {
    const opts = options || {};
    const filled = await webview.executeJavaScript(fillInputScript(calib.input, text));
    if (!filled || !filled.ok) {
      throw new Error((filled && filled.error) || 'Gagal mengisi kolom chat.');
    }
    const probe = probeTextOf(text);
    if (typeof filled.value === 'string' && probe) {
      if (!normalizeWs(filled.value).includes(probe)) {
        throw new Error('Kolom ketik terisi tapi isinya tidak cocok dengan pesan. Kalibrasi ulang?');
      }
    }
    await sleep(450);
    await this.pressEnter(webview, calib);
    if (await this.verifySent(webview, calib, probe, opts.enterVerifyTimeout || 4000, opts.verifyInterval || 400)) {
      return;
    }
    // Enter tidak terbukti mengirim -> cadangan: tombol kirim kalibrasi.
    if (calib.send) {
      let clicked = null;
      try {
        clicked = await webview.executeJavaScript(clickScript(calib.send));
      } catch (err) {
        clicked = { ok: false, error: 'Skrip klik kirim gagal dijalankan.' };
      }
      if (clicked && clicked.ok) {
        if (await this.verifySent(webview, calib, probe, opts.clickVerifyTimeout || 3000, opts.verifyInterval || 400)) {
          return;
        }
        throw new Error('Pesan tidak terkirim: Enter tidak mengirim dan tombol kirim kalibrasi tidak membuat pesan terkirim. Cek ruang akunnya (login + kalibrasi).');
      }
      throw new Error('Pesan tidak terkirim: Enter tidak mengirim dan tombol kirim kalibrasi gagal (' + ((clicked && clicked.error) || 'Gagal mengklik tombol kirim.') + ') Cek ruang akunnya (login + kalibrasi).');
    }
    throw new Error('Pesan tidak terkirim: Enter di kolom ketik tidak mengirim, dan akun ini tidak punya titik tombol kirim kalibrasi untuk cadangan. Cek ruang akunnya (login + kalibrasi).');
  },

  /*
   * PEMANASAN (1.0.4) — akar perbaikan kegagalan antar 1.0.3.
   *
   * Bukti lapangan 1.0.3 (Mac pemilik, 19:43): aplikasi baru dibuka,
   * belum ada ruang akun yang dibuka sesi itu, lalu "halo" dikirim ke
   * grup -> SEMUA antar gagal ("Kolom ketik tidak ditemukan" x4 dan
   * "GUEST_VIEW_MANAGER_CALL: Script failed to execute" x1, 0/5
   * menjawab). Sebabnya di kode lama: webview anggota baru dibuat di
   * tengah kirimGrup (ensureWebview), lalu waitReady() hanya menunggu
   * dom-ready SATU kali — bahkan resolve paksa lewat timeout 15 detik —
   * TANPA pernah memeriksa kolom ketik hasil kalibrasi benar-benar
   * sudah muncul. Halaman Muse adalah aplikasi satu-halaman: dom-ready
   * datang jauh sebelum kolom chat dirender. Di 1.0.0 relay jalan
   * karena pemilik sudah membuka tiap ruang akun (login + kalibrasi)
   * sehingga halaman tiap webview sudah termuat penuh.
   *
   * Obatnya: sebelum mengantar, PANASKAN webview — tunggu dom-ready,
   * lalu polling keberadaan kolom ketik kalibrasi sampai benar-benar
   * ditemukan (batas waktu wajar). Probe yang melempar error (guest
   * belum ter-attach, persis error GUEST_VIEW_MANAGER_CALL) dianggap
   * "belum siap" dan polling lanjut, bukan gagal.
   */
  async probeInput(webview, calib) {
    try {
      const found = await webview.executeJavaScript(probeInputScript(calib.input));
      return found === true;
    } catch (err) {
      return false; // guest belum siap / sedang navigasi: belum siap, bukan gagal
    }
  },

  /* Polling kolom ketik sampai muncul atau waktu habis. true = siap. */
  async waitForInput(webview, calib, options) {
    const opts = options || {};
    const timeout = opts.timeout || 30000;
    const interval = opts.interval || 1000;
    const started = Date.now();
    for (;;) {
      if (await this.probeInput(webview, calib)) return true;
      if (Date.now() - started >= timeout) return false;
      await sleep(interval);
    }
  },

  /*
   * Muat ulang webview lalu tunggu dom-ready yang SEGAR. Flag
   * dataset.mpReady wajib dihapus dulu: sekali '1' flag itu tidak
   * pernah direset kode lama, jadi waitReady() sesudah reload akan
   * langsung resolve tanpa menunggu apa pun.
   */
  async reloadAndWait(webview) {
    try { delete webview.dataset.mpReady; } catch (e) { /* abaikan */ }
    try { webview.reload(); } catch (e) { /* guest belum ada: abaikan, polling yang jadi gerbang */ }
    await this.waitReady(webview);
  },

  /*
   * Panaskan satu webview: dom-ready -> polling kolom ketik sampai
   * timeout. Bila belum muncul juga, muat ulang SEKALI dan polling
   * lagi. Mengembalikan true bila kolom ketik benar-benar ditemukan.
   */
  async warmUp(webview, calib, options) {
    const opts = options || {};
    const timeout = opts.timeout || 30000;
    await this.waitReady(webview);
    if (await this.waitForInput(webview, calib, { timeout, interval: opts.interval })) return true;
    await this.reloadAndWait(webview);
    return this.waitForInput(webview, calib, { timeout: Math.min(timeout, 20000), interval: opts.interval });
  },

  /*
   * PEMULIHAN "PERCAKAPAN TIDAK TERBUKA" (1.0.11) — bukti lapangan
   * 1.0.10: webview Ariel + Mika menampilkan halaman DAFTAR situs
   * Muse, bukan percakapan kalibrasi; kolom ketik tidak ada di
   * sana dan tidak ada kolektor yang bisa menolong. Jalur kini
   * MEMBEDAKAN keadaan itu dari timeout umum:
   * 1. Kolom ketik kalibrasi ada -> percakapan sudah terbuka.
   * 2. Klik entri daftar obrolan (openConversationScript) memakai
   *    petunjuk persona/nama, tunggu kolom ketik muncul.
   *    (Langkah "muat URL chat tersimpan" 1.0.11 MATI di 1.0.14:
   *    situs Muse tidak mengubah URL saat percakapan dibuka,
   *    jadi URL tidak bisa dipakai membuka apa pun — lihat
   *    catatan sidik jari di fingerprintFromCalib.)
   * Semua gagal -> { ok:false, status:'percakapan tidak terbuka' }
   * dengan rincian cara yang dicoba — pemanggil menulis status
   * persis itu ke feed + diagnostik, bukan "belum menjawab" umum.
   * Fungsi ini tidak melempar.
   */
  async openConversation(webview, calib, options) {
    const opts = options || {};
    if (await this.probeInput(webview, calib)) {
      return { ok: true, status: 'terbuka', cara: 'sudah terbuka' };
    }
    const attempts = [];
    const hints = [];
    if (opts.hintText) hints.push(String(opts.hintText).replace(/\s+/g, ' ').trim().slice(0, 48));
    if (opts.hintName) hints.push(String(opts.hintName).trim());
    let klik = null;
    try {
      klik = await webview.executeJavaScript(openConversationScript(hints));
    } catch (e) {
      klik = null;
    }
    if (klik && klik.ok) {
      if (await this.waitForInput(webview, calib, { timeout: opts.clickTimeout || 12000, interval: opts.interval })) {
        return { ok: true, status: 'terbuka', cara: 'klik daftar obrolan (' + (klik.cara || '-') + ')' };
      }
      attempts.push('klik entri daftar obrolan tidak memunculkan kolom ketik');
    } else {
      attempts.push('tidak ada entri daftar obrolan yang cocok' + (klik && typeof klik.kandidat === 'number' ? ' (' + klik.kandidat + ' kandidat baris terlihat)' : ''));
    }
    return { ok: false, status: 'percakapan tidak terbuka', cara: attempts.join('; ') };
  },

  /*
   * GERBANG PERCAKAPAN JALUR (1.0.11): pastikan percakapan
   * kalibrasi BENAR-BENAR terbuka sebelum snapshot/kirim — probe
   * kolom ketik; tidak ada -> openConversation; masih tidak ada ->
   * satu muat ulang terakhir + openConversation sekali lagi.
   * Mengembalikan { ok, status, cara } — status persis
   * 'percakapan tidak terbuka' adalah vonisnya, dibedakan dari
   * kegagalan pemanasan biasa. Tidak melempar.
   */
  async ensureConversation(webview, calib, options) {
    const opts = options || {};
    await this.waitReady(webview);
    if (await this.probeInput(webview, calib)) {
      return { ok: true, status: 'terbuka', cara: 'sudah terbuka' };
    }
    const buka = await this.openConversation(webview, calib, opts);
    if (buka.ok) return buka;
    await this.reloadAndWait(webview);
    if (await this.probeInput(webview, calib)) {
      return { ok: true, status: 'terbuka', cara: 'sesudah muat ulang' };
    }
    const buka2 = await this.openConversation(webview, calib, opts);
    if (buka2.ok) return { ok: true, status: 'terbuka', cara: buka2.cara + ' (sesudah muat ulang)' };
    return { ok: false, status: 'percakapan tidak terbuka', cara: buka2.cara || buka.cara || '' };
  },

  /*
   * TANGKAP SIDIK JARI PERCAKAPAN (1.0.14) — bahan tombol "Kunci
   * chat yang sedang terbuka ini" + langkah akhir kalibrasi.
   * Memeriksa secara STRUKTURAL bahwa sebuah percakapan sedang
   * terbuka di webview: kolom ketik kalibrasi terlihat DAN
   * daftar pesan (kolektor daftar pesan / tanda tangan) memuat
   * >= 2 baris. Layar awal gagal pemeriksaan ini — tidak ada
   * sidik jari yang bisa ditangkap dari sana. anchorText diambil
   * dari node balasan kalibrasi (pesan asisten yang diklik saat
   * kalibrasi); cadangan terakhir = baris terakhir daftar pesan.
   * Mengembalikan objek sidik jari, atau null bila halaman yang
   * terbuka bukan percakapan. Tidak melempar.
   */
  async captureFingerprint(webview, calib) {
    if (!calib || !calib.input || !calib.reply) return null;
    try {
      await this.waitReady(webview);
      if (!(await this.probeInput(webview, calib))) return null;
      const snap = await this.snapshotRows(webview, calib);
      if (!snap || !Array.isArray(snap.rows) || snap.rows.length < 2) return null;
      const aktif = snap.meta && typeof snap.meta.aktif === 'string' ? snap.meta.aktif : '';
      if (aktif && aktif !== 'daftar pesan' && aktif !== 'tanda tangan') return null;
      const d = await this.readReplyDetailed(webview, calib, '');
      let anchor = d && d.text ? normalizeWs(d.text) : '';
      // 1.0.16: jangkar dari pembaca lama bisa berupa sampah halaman
      // ("Kirim pesan", gumpalan daftar obrolan — bukti lapangan
      // 1.0.15). Jangkar yang tidak lolos validasi isi dibuang dan
      // diganti baris terakhir daftar pesan yang lolos validasi.
      if (anchor && !isPlausibleReply(anchor)) anchor = '';
      if (!anchor) {
        for (let i = snap.rows.length - 1; i >= 0; i--) {
          if (isPlausibleReply(snap.rows[i])) { anchor = normalizeWs(snap.rows[i]); break; }
        }
      }
      if (!anchor || anchor.length < 4) return null;
      let title = '';
      try {
        const t = await webview.executeJavaScript(conversationTitleScript());
        if (typeof t === 'string') title = normalizeWs(t);
      } catch (e) { title = ''; }
      return {
        anchorText: anchor,
        title,
        first: snap.rows[0],
        last: snap.rows[snap.rows.length - 1],
        at: Date.now()
      };
    } catch (e) {
      return null;
    }
  },

  /*
   * PERIKSA SIDIK JARI DI HALAMAN KINI (1.0.14): snapshot baris
   * lewat rantai kolektor yang sama dengan ronde, lalu nilai
   * apakah anchorText sidik jari ada DI DALAM daftar pesan.
   * "Ketemu" hanya sah dari tingkat kolektor daftar pesan /
   * tanda tangan — baris pindai-luas / node kalibrasi tidak
   * pernah cukup (pindai-luas bisa membaca pratinjau daftar
   * obrolan dan teks sehalaman; syarat E(c): pratinjau yang
   * memuat teks kalibrasi BUKAN bukti percakapan terbuka).
   * Mengembalikan { checked, found, rows, aktif, fingerprint }.
   * Tidak melempar.
   */
  async checkFingerprint(webview, calib, fp) {
    const f = fingerprintFromCalib({ fingerprint: fp }) || fingerprintFromCalib(calib);
    if (!f) return { checked: false, found: false, rows: [], aktif: '', fingerprint: null };
    let snap = null;
    try { snap = await this.snapshotRows(webview, calib); } catch (e) { snap = null; }
    if (!snap || !Array.isArray(snap.rows)) {
      return { checked: false, found: false, rows: [], aktif: '', fingerprint: f };
    }
    const aktif = snap.meta && typeof snap.meta.aktif === 'string' ? snap.meta.aktif : '';
    const dariDaftar = !aktif || aktif === 'daftar pesan' || aktif === 'tanda tangan';
    const found = dariDaftar && snap.rows.length >= 2 && fingerprintMatchesRows(f, snap.rows);
    return { checked: true, found, rows: snap.rows, aktif, fingerprint: f };
  },

  /*
   * PENYIAPAN SIDIK JARI UNTUK PANEN (1.0.15) — pengganti
   * gerbang ensureFingerprintConversation 1.0.14, yang DIBUANG.
   * Bukti lapangan 1.0.14 (ronde Grup Produksi 2026-12-04
   * 00:17): gerbang "verifikasi dulu, baru kirim" menahan
   * pengiriman ke KELIMA akun — nol pesan terkirim, chat tiap
   * akun kosong — karena vonisnya untuk semua akun persis sama:
   * "belum ada sidik jari percakapan" (kalibrasi warisan hanya
   * menyimpan selector; lihat temuan bentuk data di
   * fingerprintFromCalib). Desain verifikasi-sebelum-antar itu
   * SALAH untuk jalur antar: di versi <= 1.0.12 pengiriman
   * selalu jalan tanpa gerbang apa pun.
   *
   * Fungsi ini TIDAK PERNAH menghalangi pengiriman: ia hanya
   * MENYIAPKAN bahan penjaga panen untuk waitReply —
   * 1. Sidik jari tersimpan -> periksa cepat apakah ia ketemu
   *    di daftar pesan yang sedang terbuka (checkFingerprint,
   *    TANPA klik, TANPA navigasi, TANPA menunggu).
   * 2. Belum ada sidik jari -> coba tangkap dari percakapan
   *    yang sedang terbuka (captureFingerprint membaca teks
   *    node calib.reply dari DOM hidup — satu-satunya jalur
   *    penurunan yang nyata untuk kalibrasi warisan).
   * 3. Tetap tidak ada -> { fingerprint: null } dan ronde
   *    TETAP mengantar; panen berjalan tanpa mode ketat dan
   *    vonis sidik jarinya hanya hidup di status + diagnostik.
   * Pemulihan "percakan lain yang terbuka" kini sepenuhnya
   * urusan penjaga sidik jari di dalam waitReply (maks 2x
   * buka-kembali), bukan urusan sebelum-kirim.
   * Mengembalikan { fingerprint, found, derived, status }.
   * Tidak melempar, tidak mengklik, tidak menavigasi.
   */
  async sidikJariUntukPanen(webview, calib) {
    try {
      await this.waitReady(webview);
      const fp = fingerprintFromCalib(calib);
      if (fp) {
        const chk = await this.checkFingerprint(webview, calib, fp);
        return { fingerprint: fp, found: chk.found, derived: false, status: chk.found ? 'ketemu di daftar pesan' : 'tidak ketemu di daftar pesan' };
      }
      const cap = await this.captureFingerprint(webview, calib);
      if (cap) {
        return { fingerprint: cap, found: true, derived: true, status: 'tertangkap dari percakapan yang terbuka' };
      }
      return { fingerprint: null, found: false, derived: false, status: 'belum-ada-sidik-jari' };
    } catch (e) {
      return { fingerprint: null, found: false, derived: false, status: 'belum-ada-sidik-jari' };
    }
  },

  /*
   * Antar pesan dengan SATU percobaan ulang (1.0.4): kegagalan pertama
   * — kolom ketik tidak ditemukan ATAU script error seperti
   * GUEST_VIEW_MANAGER_CALL — memicu muat ulang webview + tunggu kolom
   * ketik, lalu antar ulang sekali. Masih gagal juga -> error pertama
   * dilempar supaya pemanggil menulis catatan gagal di feed.
   */
  async sendWithRetry(webview, calib, text) {
    try {
      await this.sendMessage(webview, calib, text);
    } catch (firstErr) {
      await this.reloadAndWait(webview);
      const siap = await this.waitForInput(webview, calib, { timeout: 20000 });
      if (!siap) throw firstErr;
      await this.sendMessage(webview, calib, text);
    }
  },

  /*
   * Diagnostik panen terakhir (1.0.6, diperdalam 1.0.7, diperluas
   * 1.0.8): diisi waitReply di setiap polling — { lastRead, via,
   * polls, probe, anchorText } plus 1.0.8: { observer, signals,
   * rowsDetail, beforeCount } untuk kamera diagnostik, plus 1.0.9:
   * { collector } — ringkasan penemuan global kolektor baris dari
   * snapshot terakhir (tanda tangan + jumlah cocok + wadah), plus
   * 1.0.10: { collectorAktif, watchdog } — kolektor rantai yang
   * barisnya dipakai snapshot terakhir + status watchdog keras
   * (terpicu memutus jalur / tidak terpicu). 1.0.14: {
   * sidikJari, fingerprintFound, fingerprintGuard,
   * fingerprintAnchor } — hasil periksa sidik jari jalur di
   * daftar pesan ('ketemu di daftar pesan' / 'tidak ketemu di
   * daftar pesan'), apakah pernah ketemu selama menunggu, dan
   * berapa kali penjaga sidik jari mencoba membuka kembali
   * percakapannya di tengah polling. (Bidang URL 1.0.12/1.0.13
   * dibuang: URL bukan lagi identitas percakapan.)
   * lastRead
   * adalah teks terakhir yang benar-benar berhasil dibaca pemanen
   * dari halaman anggota (mentah, sebelum validasi isi); via adalah
   * jalur pembacanya ('beda-himpunan' | 'multi' | 'list' | 'single'
   * | 'none' | 'error'); probe + anchorText menunjukkan jangkar
   * pembaca cadangan. Dengan ronde paralel pemanggil WAJIB memakai
   * diag per jalur lewat opts.diag — objek bersama ini hanya
   * cadangan kompatibilitas (penulis terakhir yang menang).
   * Pemanggil (app.js) memakai diag untuk menulis catatan timeout
   * yang menjelaskan dirinya sendiri + berkas diagnostik.
   */
  lastHarvestDiag: { lastRead: '', via: '', polls: 0, probe: '', anchorText: '', observer: '', signals: 0, rowsDetail: [], beforeCount: 0, collector: '', collectorAktif: '', watchdog: '' },

  /*
   * SNAPSHOT BARIS (1.0.8; meta kolektor 1.0.9; RANTAI KOLEKTOR
   * 1.0.10): menjalankan rantai kolektor berjenjang dan
   * menormalkan hasilnya -> { rows, meta }.
   * Rantai (syarat 1.0.10, dari bukti lapangan 1.0.9 — penemuan
   * tanda tangan bisa menemukan 0 baris di halaman asli):
   * 1. TANDA TANGAN struktural (collectRowsScript, 1.0.9) — dipakai
   *    bila menghasilkan >= 2 baris.
   * 2. DAFTAR PESAN SEJATI (collectRowsFromListScript, 1.0.12) —
   *    daftar diturunkan dari kolom ketik kalibrasi, baris =
   *    wadah-wadah pesan di dalamnya; dipakai bila menghasilkan
   *    >= 2 baris. Tingkat ini ditambahkan dari bukti lapangan
   *    1.0.11: pindai-luas memilih wadah akar tata-letak yang
   *    barisnya teks sidebar + placeholder, dan area tanda tangan
   *    bisa menyempit ke wadah satu pesan.
   * 3. PINDAI-LUAS (collectRowsWideScript) — pindai wadah leluhur
   *    bersama kolom ketik + node kalibrasi tanpa menebak kelas;
   *    dipakai bila menghasilkan >= 2 baris, atau lebih banyak
   *    dari tingkat di atasnya.
   * 4. NODE KALIBRASI — teks node balasan kalibrasi itu sendiri
   *    sebagai himpunan 1 baris (persis bahan status uji diri
   *    'satu'), hanya bila ketiga tingkat di atas kosong.
   * rows = [teks ternormalisasi, tanpa baris kosong]; rows === null
   * berarti SEMUA tingkat gagal (skrip error / halaman tidak
   * terbaca) — dibedakan dari halaman yang sah tapi kosong
   * (rows = []). meta merangkum penemuan: { sigTotal, sigArea,
   * rowsCount, areaDesc, sigDesc, listDesc, aktif, rantai,
   * ringkas } — rantai = [{ nama, baris }] jumlah baris TIAP
   * kolektor yang dicoba (null = kolektor itu gagal), aktif =
   * kolektor yang barisnya dipakai; ringkas adalah satu kalimat
   * siap tulis untuk diagnostik yang memuat rantai itu. Hasil
   * guest berbentuk daftar polos (kalengan uji lama) tetap diterima
   * dengan meta null. Fungsi ini tidak pernah melempar.
   */
  async snapshotRows(webview, calib) {
    const rantai = [];
    const catat = (nama, rows) => rantai.push({ nama, baris: rows ? rows.length : null });
    const ringkasRantai = () => 'rantai kolektor: ' + rantai.map((x) => x.nama + '=' + (x.baris === null ? 'gagal' : x.baris + ' baris')).join(', ');
    // URL + judul webview saat snapshot (1.0.16, bahan dump DOM di
    // diagnostik): dibaca host dari webview itu sendiri — satu
    // tempat untuk semua tingkat kolektor, bukan dari guest.
    let halUrl = '';
    let halJudul = '';
    try { if (webview && typeof webview.getURL === 'function') halUrl = webview.getURL() || ''; } catch (e) { halUrl = ''; }
    try { if (webview && typeof webview.getTitle === 'function') halJudul = webview.getTitle() || ''; } catch (e) { halJudul = ''; }
    const domDumpDari = (guest, rowsArr) => ({
      url: halUrl,
      title: halJudul,
      candidates: (guest && Array.isArray(guest.candidates)) ? guest.candidates : [],
      dropped: (guest && Array.isArray(guest.dropped)) ? guest.dropped : [],
      rowsSample: (rowsArr || []).slice(0, 15).map((t) => String(t).slice(0, 200))
    });
    // Tingkat 1: tanda tangan struktural.
    let sigRows = null;
    let sigMeta = null;
    try {
      const r = await webview.executeJavaScript(collectRowsScript(calib.reply, calib.input));
      if (Array.isArray(r)) {
        sigRows = r.map((t) => normalizeWs(t)).filter((t) => t);
      } else if (r && Array.isArray(r.rows)) {
        sigRows = r.rows.map((t) => normalizeWs(t)).filter((t) => t);
        sigMeta = {
          sigTotal: typeof r.sigTotal === 'number' ? r.sigTotal : 0,
          sigArea: typeof r.sigArea === 'number' ? r.sigArea : 0,
          areaDesc: typeof r.areaDesc === 'string' ? r.areaDesc : '',
          sigDesc: typeof r.sigDesc === 'string' ? r.sigDesc : '',
          listDesc: typeof r.listDesc === 'string' ? r.listDesc : ''
        };
      }
    } catch (err) {
      sigRows = null;
    }
    catat('tanda tangan', sigRows);
    if (sigRows && sigRows.length >= 2) {
      const meta = sigMeta || { sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      meta.rowsCount = sigRows.length;
      meta.aktif = 'tanda tangan';
      meta.rantai = rantai.slice();
      meta.domDump = domDumpDari(null, sigRows);
      meta.ringkas = 'tanda tangan ' + (meta.sigDesc || '-') + ': ' + meta.sigTotal +
        ' elemen cocok di seluruh dokumen, ' + meta.sigArea + ' di area percakapan, ' +
        meta.rowsCount + ' baris terkumpul; wadah ' + (meta.listDesc || meta.areaDesc || '-') +
        '; kolektor aktif: tanda tangan; ' + ringkasRantai();
      return { rows: sigRows, meta };
    }
    // Tingkat 2 (1.0.12): DAFTAR PESAN SEJATI dari kolom ketik
    // kalibrasi — daftar diturunkan dari struktur percakapan
    // (saudara cabang composer di bawah kolom chat yang sama),
    // baris = wadah-wadah pesan di dalamnya, diambil segar tiap
    // panggilan. Menggantikan peran pindai-luas sebagai penopang
    // utama saat tanda tangan buta: bukti 1.0.11 menunjukkan
    // pindai-luas memilih wadah akar tata-letak (barisnya teks
    // sidebar + placeholder), sementara daftar sejati tidak
    // pernah ditebak dari skor anak sehalaman.
    let listRows = null;
    let listDesc = '';
    let listGuest = null;
    try {
      const r = await webview.executeJavaScript(collectRowsFromListScript(calib.input, calib.reply));
      if (r && Array.isArray(r.rows)) {
        listRows = r.rows.map((t) => normalizeWs(t)).filter((t) => t);
        listDesc = typeof r.listDesc === 'string' ? r.listDesc : '';
        listGuest = r;
      }
    } catch (err) {
      listRows = null;
    }
    catat('daftar pesan', listRows);
    if (listRows && listRows.length >= 2) {
      const meta = {
        sigTotal: sigMeta ? sigMeta.sigTotal : 0,
        sigArea: sigMeta ? sigMeta.sigArea : 0,
        rowsCount: listRows.length,
        areaDesc: listDesc,
        sigDesc: sigMeta ? sigMeta.sigDesc : '',
        listDesc,
        aktif: 'daftar pesan',
        rantai: rantai.slice(),
        domDump: domDumpDari(listGuest, listRows)
      };
      meta.ringkas = 'daftar pesan sejati (dari kolom ketik kalibrasi): ' + listRows.length +
        ' baris terkumpul dari wadah ' + (listDesc || '-') +
        '; kolektor aktif: daftar pesan; ' + ringkasRantai();
      return { rows: listRows, meta };
    }
    // Tingkat 3: pindai-luas area percakapan.
    let wideRows = null;
    let wideWadah = '';
    let wideDitolak = '';
    try {
      const r = await webview.executeJavaScript(collectRowsWideScript(calib.input, calib.reply));
      if (r && Array.isArray(r.rows)) {
        wideRows = r.rows.map((t) => normalizeWs(t)).filter((t) => t);
        wideWadah = typeof r.wadah === 'string' ? r.wadah : '';
        // Penolakan wadah BODY (1.0.11): halaman daftar/home —
        // dicatat supaya diagnostik menyebutnya, bukan diam.
        wideDitolak = typeof r.ditolak === 'string' ? r.ditolak : '';
      }
    } catch (err) {
      wideRows = null;
    }
    catat('pindai-luas', wideRows);
    if (wideRows && wideRows.length >= 2) {
      const meta = {
        sigTotal: sigMeta ? sigMeta.sigTotal : 0,
        sigArea: sigMeta ? sigMeta.sigArea : 0,
        rowsCount: wideRows.length,
        areaDesc: wideWadah,
        sigDesc: sigMeta ? sigMeta.sigDesc : '',
        listDesc: wideWadah,
        aktif: 'pindai-luas',
        rantai: rantai.slice(),
        domDump: domDumpDari(null, wideRows)
      };
      meta.ringkas = 'pindai-luas: ' + wideRows.length + ' baris terkumpul dari wadah ' + (wideWadah || '-') +
        '; kolektor aktif: pindai-luas; ' + ringkasRantai();
      return { rows: wideRows, meta };
    }
    // Tingkat 1/2/3 menghasilkan < 2 baris: pakai yang lebih banyak.
    const sebagian = (sigRows && sigRows.length) ? { rows: sigRows, aktif: 'tanda tangan' }
      : (listRows && listRows.length) ? { rows: listRows, aktif: 'daftar pesan' }
      : (wideRows && wideRows.length) ? { rows: wideRows, aktif: 'pindai-luas' }
      : null;
    if (sebagian) {
      const meta = sigMeta || { sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      meta.rowsCount = sebagian.rows.length;
      meta.aktif = sebagian.aktif;
      meta.rantai = rantai.slice();
      meta.domDump = domDumpDari(sebagian.aktif === 'daftar pesan' ? listGuest : null, sebagian.rows);
      meta.ringkas = 'kolektor aktif: ' + sebagian.aktif + ' (' + sebagian.rows.length + ' baris); ' + ringkasRantai();
      return { rows: sebagian.rows, meta };
    }
    // Tingkat 4: node kalibrasi itu sendiri.
    const d = await this.readReplyDetailed(webview, calib, '');
    const nodeRows = d && d.text ? [normalizeWs(d.text)].filter((t) => t) : [];
    catat('node kalibrasi', nodeRows);
    if (nodeRows.length) {
      const meta = {
        sigTotal: sigMeta ? sigMeta.sigTotal : 0,
        sigArea: sigMeta ? sigMeta.sigArea : 0,
        rowsCount: nodeRows.length,
        areaDesc: '', sigDesc: sigMeta ? sigMeta.sigDesc : '', listDesc: '',
        aktif: 'node kalibrasi',
        rantai: rantai.slice(),
        domDump: domDumpDari(null, nodeRows)
      };
      meta.ringkas = 'kolektor aktif: node kalibrasi (1 baris); ' + ringkasRantai();
      return { rows: nodeRows, meta };
    }
    // Semua tingkat kosong/gagal: bedakan "halaman terbaca tapi
    // kosong" (salah satu kolektor menjawab daftar kosong) dari
    // "snapshot gagal total" (rows null).
    const terbacaKosong = sigRows !== null || listRows !== null || wideRows !== null;
    if (wideDitolak) {
      // Penolakan BODY (1.0.11) adalah temuan diagnostik tersendiri
      // (halaman daftar/home, percakapan tidak terbuka) — meta tetap
      // dibawa walau baris kosong, supaya berkas diagnostik
      // menyebutnya persis.
      const meta = {
        sigTotal: sigMeta ? sigMeta.sigTotal : 0,
        sigArea: sigMeta ? sigMeta.sigArea : 0,
        rowsCount: 0,
        areaDesc: wideWadah,
        sigDesc: sigMeta ? sigMeta.sigDesc : '',
        listDesc: wideWadah,
        aktif: 'pindai-luas (ditolak)',
        rantai: rantai.slice(),
        domDump: domDumpDari(null, [])
      };
      meta.ringkas = 'pindai-luas DITOLAK: wadah terpilih selevel BODY (' + (wideWadah || '-') + ') — halaman bukan percakapan terbuka; kolektor aktif: tidak ada; ' + ringkasRantai();
      return { rows: [], meta };
    }
    // Semua tingkat kosong/gagal — meta tetap dibawa (rantai +
    // dump kosong) supaya berkas diagnostik tidak bisu: kegagalan
    // total pun menjelaskan dirinya sendiri (1.0.16).
    const metaAkhir = {
      sigTotal: sigMeta ? sigMeta.sigTotal : 0,
      sigArea: sigMeta ? sigMeta.sigArea : 0,
      rowsCount: 0,
      areaDesc: '', sigDesc: sigMeta ? sigMeta.sigDesc : '', listDesc: '',
      aktif: 'tidak ada',
      rantai: rantai.slice(),
      domDump: domDumpDari(null, [])
    };
    metaAkhir.ringkas = 'semua kolektor gagal/kosong; ' + ringkasRantai();
    return { rows: terbacaKosong ? [] : null, meta: metaAkhir };
  },

  /*
   * BEDA-HIMPUNAN MULTISET (1.0.8) — penilai panen utama, murni di
   * host supaya bisa diuji tanpa DOM. beforeRows = teks baris
   * ternormalisasi dari snapshot SEBELUM kirim; rowsNow = snapshot
   * saat ini; sentText = pesan yang baru dikirim.
   * Aturannya:
   * - Tiap baris kini dicocokkan dengan hitungan kemunculan di
   *   beforeRows (multiset): teks yang sudah ada sebanyak jumlah
   *   lamanya berstatus 'sudah ada sebelum kirim' — balasan baru
   *   yang teksnya KEMBAR dengan baris lama tetap terdeteksi
   *   sebagai baris ekstra, bukan tertelan himpunan.
   * - Baris pesan terkirim sendiri (kecocokan baru pertama yang
   *   memuat teks terkirim, sesudah baris lama tertelan hitungan
   *   beforeRows) berstatus 'pesan terkirim sendiri' dan tidak
   *   pernah jadi kandidat; kandidat wajib muncul SESUDAH posisinya
   *   (bila baris terkirim tidak ditemukan di daftar — mis. tingkat
   *   kumpul berubah — aturan posisi dilonggarkan).
   * - Baris baru lain wajib lolos validasi isi yang sama seperti
   *   1.0.4 (plausibleReason); yang tertolak dicatat alasannya.
   * Kandidat = baris lolos TERAKHIR menurut urutan dokumen.
   * Mengembalikan { candidate, candidateIndex, details } — details
   * adalah rincian per baris untuk kamera diagnostik.
   *
   * MODE KETAT (1.0.13, options.strict — dinyalakan waitReply
   * bila jalur membawa sidik jari percakapan, 1.0.14): baris baru yang MEMUAT teks pesan
   * terkirim sebagai bagiannya (baris gabungan sidebar / baris
   * pesan pemilik yang teragregasi, seperti "keberhasilan" palsu
   * Manohara di ronde 1.0.12) DITOLAK sebagai kandidat, alasannya
   * tercatat — balasan asisten atas pesan ini tidak pernah berupa
   * baris yang menelan teks pesan itu sendiri. Tanpa mode ketat
   * perilaku persis 1.0.8 (balasan yang mengutip pesan tetap bisa
   * jadi kandidat; jangkar cadangan adalah jaringnya).
   */
  evaluateRows(beforeRows, rowsNow, sentText, options) {
    const strict = !!(options && options.strict);
    const before = Array.isArray(beforeRows) ? beforeRows : [];
    const now = Array.isArray(rowsNow) ? rowsNow : [];
    const counts = new Map();
    before.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
    const sentNorm = normalizeWs(sentText || '');
    const probe = probeTextOf(sentText || '');
    const isSentRow = (t) => !!t && ((!!sentNorm && (t === sentNorm || t.indexOf(sentNorm) !== -1)) || (!!probe && t.indexOf(probe) !== -1));
    // Baris terkirim = kecocokan BARU PERTAMA sesudah konsumsi
    // multiset beforeRows — BUKAN kecocokan terakhir: balasan yang
    // mengutip teks terkirim (mis. "halo luna, ada apa?") juga
    // memuat pola pesan terkirim, dan menandai DIA sebagai baris
    // terkirim akan menelan balasan itu sendiri (temuan review
    // 1.0.8). Baris lama yang teksnya sama tertelan hitungan
    // beforeRows lebih dulu, jadi yang tersisa memang baris kiriman.
    let sentIdx = -1;
    {
      const sisaHitung = new Map(counts);
      for (let i = 0; i < now.length; i++) {
        const sisa = sisaHitung.get(now[i]) || 0;
        if (sisa > 0) { sisaHitung.set(now[i], sisa - 1); continue; }
        if (isSentRow(now[i])) { sentIdx = i; break; }
      }
    }
    const details = [];
    let candidate = null;
    let candidateIndex = -1;
    now.forEach((t, i) => {
      const sisa = counts.get(t) || 0;
      if (sisa > 0) {
        counts.set(t, sisa - 1);
        details.push({ text: t, status: 'sudah ada sebelum kirim' });
        return;
      }
      if (i === sentIdx) {
        details.push({ text: t, status: 'pesan terkirim sendiri' });
        return;
      }
      if (sentIdx >= 0 && i < sentIdx) {
        details.push({ text: t, status: 'baru, tapi posisinya sebelum pesan terkirim — diabaikan' });
        return;
      }
      if (strict && sentNorm && (t === sentNorm || (sentNorm.length >= 4 && t.indexOf(sentNorm) !== -1))) {
        details.push({ text: t, status: 'baru, ditolak: memuat teks pesan terkirim sebagai bagiannya (baris gabungan / bukan balasan atas pesan ini — anti-salah-ambil)' });
        return;
      }
      const alasan = plausibleReason(t);
      if (alasan) {
        details.push({ text: t, status: 'baru, ditolak validasi: ' + alasan });
        return;
      }
      details.push({ text: t, status: 'KANDIDAT balasan baru' });
      candidate = t;
      candidateIndex = i;
    });
    return { candidate, candidateIndex, details };
  },

  /* Alasan penolakan validasi panen — diekspos untuk uji headless. */
  plausibleReason,

  /*
   * REGISTRASI SINYAL PENGAMAT (1.0.8): app.js mendengar event
   * 'console-message' tiap webview; teriakan "MP-SINYAL-PANEN" dari
   * pengamat guest diterjemahkan menjadi noteSignal(webview) di
   * sini. waitReply tidur dalam irisan pendek yang berakhir lebih
   * awal begitu hitungan sinyal webview itu berubah — jadi cek
   * panen berjalan SAAT perubahan dirender, bukan menunggu siklus
   * polling. Penghitung per webview (Map), tanpa keadaan bersama
   * antar anggota.
   */
  _signals: new Map(),

  noteSignal(webview) {
    const e = this._signals.get(webview) || { count: 0 };
    e.count += 1;
    this._signals.set(webview, e);
  },

  signalCount(webview) {
    const e = this._signals.get(webview);
    return e ? e.count : 0;
  },

  /* Tidur maks. ms, bangun lebih awal bila sinyal webview berubah. */
  async _waitSlice(webview, ms) {
    const start = Date.now();
    const c0 = this.signalCount(webview);
    while (Date.now() - start < ms) {
      if (this.signalCount(webview) !== c0) return true;
      await sleep(Math.min(150, Math.max(1, ms - (Date.now() - start))));
    }
    return this.signalCount(webview) !== c0;
  },

  /*
   * Pasang pengamat hidup di halaman anggota (1.0.8). Hasil
   * dinormalkan { ok, watched } / { ok:false, error } — fungsi ini
   * tidak melempar; kegagalan pasang BUKAN kegagalan panen (polling
   * lambat tetap berjalan), tapi WAJIB tercatat di diagnostik.
   */
  async installObserver(webview, calib) {
    try {
      const r = await webview.executeJavaScript(installObserverScript(calib.reply, calib.input));
      if (r && r.ok) return { ok: true, watched: typeof r.watched === 'string' ? r.watched : 'wadah pesan' };
      return { ok: false, error: (r && r.error) || 'hasil pemasangan pengamat tidak dikenal' };
    } catch (err) {
      return { ok: false, error: 'skrip pengamat gagal dijalankan di halaman' };
    }
  },

  /*
   * Menunggu balasan baru dari anggota (1.0.8: beda-himpunan utama
   * + pengamat pemicu; 1.0.7 jangkar turun jadi cadangan).
   *
   * Jalur utama — BEDA-HIMPUNAN (aktif bila opts.beforeRows adalah
   * daftar baris dari snapshotRows SEBELUM kirim): tiap cek
   * mengambil snapshot baris kini dan menilainya dengan
   * evaluateRows. Kandidat diterima sesudah teksnya STABIL pada 2
   * polling berturut-turut (teks yang masih berubah = balasan
   * sedang ditulis/streaming — menunggu stabil menutup panen
   * setengah jadi). Jalur ini tidak peduli struktur node sama
   * sekali: yang dibandingkan himpunan teks baris, jadi kasus yang
   * membunuh pembaca jangkar di DOM asli (balasan menempel di node
   * baseline / wadah berbeda) tetap terpanen.
   *
   * Pemicu cek — PENGAMAT HIDUP: di awal penungguan pengamat
   * MutationObserver dipasang (installObserver); sesudah itu tidur
   * antar cek adalah irisan yang berakhir SAAT sinyal perubahan
   * tiba dari halaman (target ±1 detik sesudah balasan selesai
   * dirender), dengan opts.interval (bawaan 5000 ms) sebagai jaring
   * pengaman polling lambat bila pengamat gagal terpasang atau
   * halamannya diam. Cek pertama berjalan segera (tanpa tidur).
   *
   * Jalur cadangan — PEMBACA JANGKAR 1.0.7 (readReplyDetailed):
   * dijalankan pada cek yang tidak menghasilkan kandidat
   * beda-himpunan (atau bila snapshot tidak tersedia); aturan
   * penerimaannya persis lama (lolos validasi isi DAN (fresh ATAU
   * teks !== baseline), stabil 3 bacaan). Hasil mana pun yang
   * mencapai kestabilan duluan yang dipakai.
   *
   * Mengembalikan teks balasan, atau null bila waktu habis.
   * Diagnostik ditulis ke opts.diag (WAJIB per jalur pada ronde
   * paralel) dan ke Relay.lastHarvestDiag sebagai cadangan.
   */
  async waitReply(webview, calib, options) {
    const opts = options || {};
    const baseline = opts.baseline || '';
    const baselineNodeKey = opts.baselineNodeKey || '';
    const timeout = opts.timeout || 150000;
    const interval = opts.interval || 5000;
    const probe = probeTextOf(opts.sentText || '');
    const beforeRows = Array.isArray(opts.beforeRows) ? opts.beforeRows : null;
    const started = Date.now();
    const diag = opts.diag && typeof opts.diag === 'object' ? opts.diag : {};
    diag.lastRead = '';
    diag.via = '';
    diag.polls = 0;
    diag.probe = probe;
    diag.anchorText = '';
    diag.observer = '';
    diag.signals = 0;
    diag.rowsDetail = [];
    diag.beforeCount = beforeRows ? beforeRows.length : 0;
    diag.collector = '';
    diag.collectorAktif = '';
    diag.watchdog = '';
    diag.domDump = null; // dump struktur DOM snapshot terakhir (1.0.16)
    diag.sidikJari = 'tidak diperiksa';
    diag.fingerprintFound = false;
    diag.fingerprintGuard = 0;
    diag.fingerprintAnchor = '';
    /*
     * PANEN JALUR B — PRATINJAU DAFTAR OBROLAN (1.0.20). Aktif
     * HANYA bila snapshot sebelum kirim (opts.beforeMeta, dibawa
     * app.js dari lane.beforeMeta) membuktikan TIDAK ada daftar
     * pesan sejati: kolektor aktifnya 'pindai-luas' (tanda tangan
     * + daftar pesan sama-sama < 2 baris — jendela parkir di
     * halaman daftar). Baseline jalur B = segmen pratinjau dari
     * beforeRows yang sama. Jalur A (beda-himpunan + jangkar di
     * bawah) tidak berubah sama sekali; jalur B hanya menilai
     * snapshot yang toh sudah diambil jalur A, dan menyerah
     * permanen begitu daftar pesan sejati muncul di tengah
     * polling (jalur A mengambil alih — lihat bloknya di bawah).
     */
    diag.jalurB = 'tidak aktif';
    diag.pratinjauBaseline = '';
    diag.pratinjauTerakhir = '';
    diag.pratinjauKepotong = false;
    /*
     * Catatan gerak pratinjau (1.0.22): teks pratinjau mentah
     * baseline + terakhir, vonis berubah/beku, dan hitungan baca
     * snapshot yang digantung guest. Berkas Luna 1.0.21
     * (07-58-23) berakhir senyap di titik ini — jalur B "tidak
     * aktif", nol segmen asisten di baseline maupun penutup —
     * tanpa bisa membuktikan pratinjaunya bergerak atau beku.
     * Kini setiap timeout jalur B meninggalkan buktinya.
     * (Akar "tidak aktif" di berkas itu: jalur diskusi app.js
     * tidak meneruskan beforeMeta ke waitReply — diperbaiki di
     * app.js 1.0.22; persenjataan di sini tetap mensyaratkan
     * snapshot sebelum kirim, persis 1.0.20.)
     */
    diag.pratinjauBaselineTeks = '';
    diag.pratinjauTerakhirTeks = '';
    diag.pratinjauBerubah = false;
    diag.pratinjauBacaTimeout = 0;
    const beforeMetaAktif = opts.beforeMeta && typeof opts.beforeMeta.aktif === 'string' ? opts.beforeMeta.aktif : '';
    let jalurBAktif = !!beforeRows && beforeMetaAktif === 'pindai-luas';
    const jalurBPernahAktif = jalurBAktif;
    const segsBaselineB = jalurBAktif ? previewSegmentsFromRows(beforeRows) : [];
    let tandaTanganB = '';
    if (jalurBAktif) {
      diag.jalurB = 'aktif — panen pratinjau daftar obrolan (snapshot sebelum kirim tidak memuat daftar pesan sejati)';
      const asB = segsBaselineB.filter((s) => s.role === 'asisten');
      diag.pratinjauBaseline = asB.length ? asB[asB.length - 1].text : '';
      diag.pratinjauTerakhir = diag.pratinjauBaseline;
      tandaTanganB = previewRowsSignature(beforeRows);
      diag.pratinjauBaselineTeks = tandaTanganB;
      diag.pratinjauTerakhirTeks = tandaTanganB;
    }
    let candBLast = '';
    let candBStable = 0;
    let candBKepotong = false;
    this.lastHarvestDiag = diag;
    /*
     * PANEN KETAT ANTI-SALAH-AMBIL (1.0.13; pemicu diganti
     * 1.0.14, diturunkan pangkat 1.0.15): bila jalur membawa
     * SIDIK JARI percakapan (opts.fingerprint — disiapkan
     * Relay.sidikJariUntukPanen sebelum antar, TANPA kuasa
     * menghalangi pengiriman; penjaga di bawah yang menjaga
     * panennya), kandidat
     * beda-himpunan HANYA boleh berasal dari kolektor daftar
     * pesan / tanda tangan — tingkat pindai-luas (dan node
     * kalibrasi) turun jadi diagnostik saja, karena pindai-luas
     * di halaman yang salah terbukti mengangkat teks gabungan
     * sehalaman sebagai "balasan" (kasus Manohara 1.0.12:
     * daftar nama berkas kepanen sebagai balasan terverifikasi).
     * evaluateRows juga dinilai mode ketat: baris yang memuat
     * teks terkirim sebagai bagiannya tertolak.
     */
    const fpJalur = fingerprintFromCalib({ fingerprint: opts.fingerprint }) || fingerprintFromCalib(opts.fingerprint);
    const panenKetat = !!fpJalur;
    if (fpJalur) diag.fingerprintAnchor = fpJalur.anchorText;
    /*
     * WATCHDOG KERAS (1.0.10) — syarat dari bukti lapangan 1.0.9:
     * ronde "@Manohara HEI" 22:07 tidak menghasilkan berkas
     * diagnostik sampai 22:10 — jalur timeout entah menggantung
     * melewati batasnya sendiri atau berakhir senyap. Akar
     * strukturalnya: seluruh penungguan adalah rantai await atas
     * skrip guest; SATU panggilan executeJavaScript yang tidak
     * pernah kembali (guest macet/navigasi menggantung) membekukan
     * loop selamanya dan batas waktu tidak pernah diperiksa lagi.
     * Obatnya: timer independen di host yang TIDAK bergantung pada
     * kesehatan loop — setiap await yang menyentuh guest diadu
     * (Promise.race) melawan janji batas waktu ini; siapa pun yang
     * menang, jalur TIDAK BISA melewati batasnya. Janji yang kalah
     * lomba tidak pernah melempar (snapshotRows/readReplyDetailed/
     * installObserver/_waitSlice semuanya fungsi total), jadi tidak
     * ada unhandled rejection yang tertinggal.
     */
    const WATCHDOG = '__mpWatchdog__';
    let watchdogFired = false;
    let wdTimer = null;
    const expired = new Promise((resolve) => {
      wdTimer = setTimeout(() => { watchdogFired = true; resolve(WATCHDOG); }, timeout);
    });
    const wdStop = () => { if (wdTimer) { clearTimeout(wdTimer); wdTimer = null; } };
    const race = (p) => Promise.race([p, expired]);
    /*
     * BATAS BACA LEMBUT JALUR B (1.0.22): satu panggilan guest
     * yang menggantung tidak boleh menelan seluruh ronde (berkas
     * Luna 1.0.21: watchdog memutus tepat di 90000 ms dengan
     * pengamat cuma menerima 18 sinyal). Selama jalur B
     * bersenjata, snapshot siklus diadu JUGA melawan batas
     * lembut — sepertiga sisa waktu, terkunci 2–20 detik:
     * kelewat = siklus itu dilewati (tercatat di
     * diag.pratinjauBacaTimeout), loop lanjut; janji yang kalah
     * lomba adalah fungsi total (tidak pernah melempar), dan
     * watchdog keras di atas tetap batas mutlaknya. Tanpa jalur
     * B, snapshot diadu persis seperti 1.0.20/1.0.21 — jalur A
     * tidak berubah.
     */
    const BACA_TIMEOUT = '__mpBacaTimeout__';
    const raceBaca = (p) => {
      const sisa = Math.max(0, timeout - (Date.now() - started));
      const anggaran = Math.max(2000, Math.min(20000, Math.floor(sisa / 3)));
      let timerBaca = null;
      const lembut = new Promise((resolve) => { timerBaca = setTimeout(() => resolve(BACA_TIMEOUT), anggaran); });
      return Promise.race([p, expired, lembut]).then((v) => { if (timerBaca) clearTimeout(timerBaca); return v; });
    };
    // Pengamat hidup dipasang di awal penungguan; kegagalan pasang
    // dicatat jujur di diag dan polling lambat tetap jadi pengaman.
    // Pemasangannya pun diadu melawan watchdog: guest yang macet di
    // langkah ini tidak boleh menelan seluruh batas waktu diam-diam.
    const sig0 = this.signalCount(webview);
    if (opts.skipObserver) {
      diag.observer = 'dilewati oleh pemanggil';
    } else {
      const obs = await race(this.installObserver(webview, calib));
      if (obs === WATCHDOG) {
        diag.observer = 'dipotong watchdog saat pemasangan (guest tidak menjawab)';
        diag.watchdog = 'watchdog keras memutus jalur pada batas ' + timeout + ' ms: pemasangan pengamat menggantung';
        diag.signals = this.signalCount(webview) - sig0;
        wdStop();
        return null;
      }
      diag.observer = obs.ok ? ('terpasang: ' + obs.watched) : ('gagal: ' + obs.error);
    }
    let candLast = '';
    let candStable = 0;
    let anchLast = '';
    let anchStable = 0;
    let first = true;
    while (Date.now() - started < timeout) {
      if (!first) {
        const tidur = await race(this._waitSlice(webview, Math.min(interval, Math.max(0, timeout - (Date.now() - started)))));
        if (tidur === WATCHDOG) break;
        if (Date.now() - started >= timeout) break;
      }
      first = false;
      diag.polls += 1;
      diag.signals = this.signalCount(webview) - sig0;
      /*
       * PENJAGA SIDIK JARI DI TENGAH POLLING (1.0.14): dinilai
       * dari snapshot siklus ini sendiri (di jalur utama di
       * bawah) — webview yang menyimpang ke percakapan lain di
       * tengah ronde terlihat dari anchorText yang lenyap dari
       * daftar pesan, dan gerbang klik-daftar dicoba lagi dari
       * sana (maks 2 kali, tercatat di diag.fingerprintGuard).
       * Tidak ada pemeriksaan URL dalam bentuk apa pun: URL
       * situs Muse tidak berubah antar percakapan.
       */
      // Jalur utama: beda-himpunan baris.
      if (beforeRows) {
        // Baca snapshot: batas lembut raceBaca HANYA selama
        // jalur B bersenjata (1.0.22); selain itu race persis
        // 1.0.20/1.0.21. Kelewat batas lembut -> snap null,
        // siklus ini tanpa snapshot (pembaca jangkar di bawah
        // tetap berjalan seperti biasa).
        const snapMentah = jalurBAktif
          ? await raceBaca(this.snapshotRows(webview, calib))
          : await race(this.snapshotRows(webview, calib));
        if (snapMentah === WATCHDOG) break;
        const snap = snapMentah === BACA_TIMEOUT ? null : snapMentah;
        if (snapMentah === BACA_TIMEOUT) diag.pratinjauBacaTimeout += 1;
        if (snap && snap.meta) {
          diag.collector = snap.meta.ringkas;
          if (snap.meta.aktif) diag.collectorAktif = snap.meta.aktif;
          if (snap.meta.domDump) diag.domDump = snap.meta.domDump; // dump DOM terbaru (1.0.16)
        }
        if (snap && snap.rows) {
          if (fpJalur) {
            const aktifFp = snap.meta && typeof snap.meta.aktif === 'string' ? snap.meta.aktif : '';
            const dariDaftarFp = !aktifFp || aktifFp === 'daftar pesan' || aktifFp === 'tanda tangan';
            const ketemuFp = dariDaftarFp && fingerprintMatchesRows(fpJalur, snap.rows);
            diag.sidikJari = ketemuFp ? 'ketemu di daftar pesan' : 'tidak ketemu di daftar pesan';
            if (ketemuFp) {
              diag.fingerprintFound = true;
            } else if (dariDaftarFp && snap.rows.length >= 2 && diag.fingerprintGuard < 2) {
              // Daftar pesan LAIN yang terbuka (bukan percakapan
              // relay): coba buka kembali percakapan sidik jari
              // lewat daftar obrolan, lalu lanjut siklus berikut.
              diag.fingerprintGuard += 1;
              try { await race(webview.executeJavaScript(openConversationScript(fingerprintHints(fpJalur, {})))); } catch (e) { /* abaikan: siklus berikut menilai lagi */ }
              continue;
            }
          }
          const ev = this.evaluateRows(beforeRows, snap.rows, opts.sentText || '', { strict: panenKetat });
          diag.rowsDetail = ev.details;
          let kandidat = ev.candidate;
          if (kandidat && panenKetat) {
            const aktifK = snap.meta && typeof snap.meta.aktif === 'string' ? snap.meta.aktif : '';
            if (aktifK !== 'tanda tangan' && aktifK !== 'daftar pesan') {
              const detK = ev.details[ev.candidateIndex];
              if (detK) detK.status = 'KANDIDAT ditolak: berasal dari kolektor ' + (aktifK || 'tidak dikenal') + ' — anti-salah-ambil: saat sidik jari percakapan terkunci hanya kolektor daftar pesan / tanda tangan yang boleh memanen; pindai-luas hanya diagnostik';
              kandidat = null;
            }
          }
          if (kandidat) {
            diag.lastRead = kandidat;
            diag.via = 'beda-himpunan';
            if (kandidat === candLast) candStable += 1;
            else { candLast = kandidat; candStable = 1; }
            if (candStable >= 2) { wdStop(); return kandidat; }
            continue; // kandidat ada tapi belum stabil: tunggu sinyal/polling berikutnya
          }
          candLast = '';
          candStable = 0;
          if (snap.rows.length) diag.lastRead = snap.rows[snap.rows.length - 1];
          /*
           * PANEN JALUR B (1.0.20) — dinilai dari snapshot siklus
           * ini juga, sesudah jalur A tidak menghasilkan kandidat
           * (kandidat jalur A selalu menang: bloknya `continue`
           * sebelum sampai sini). Kolektor aktif siklus ini yang
           * memutuskan: 'daftar pesan'/'tanda tangan' = percakapan
           * kebuka di tengah polling -> jalur B menyerah permanen
           * dan jalur A mengambil alih; 'pindai-luas' = halaman
           * masih daftar -> nilai pratinjaunya. Kandidat wajib
           * STABIL 2 polling berturut-turut (aturan yang sama
           * dengan jalur A: segmen yang masih berubah = balasan
           * masih mengalir di pratinjau); tidur antar polling
           * digerakkan sinyal pengamat hidup yang sama, jadi
           * panennya mendarat ±1 detik sesudah pratinjau berhenti
           * berubah — realtime dari permukaan yang terbukti hidup.
           */
          if (jalurBAktif) {
            const aktifNow = snap.meta && typeof snap.meta.aktif === 'string' ? snap.meta.aktif : '';
            if (aktifNow === 'daftar pesan' || aktifNow === 'tanda tangan') {
              jalurBAktif = false;
              diag.jalurB = 'diambil alih jalur A — daftar pesan sejati muncul di tengah polling';
            } else if (aktifNow === 'pindai-luas') {
              // Gerak pratinjau mentah (1.0.22): tanda tangan
              // baris pratinjau siklus ini vs baseline — berubah
              // atau beku tercatat apa pun hasil penilaiannya.
              const tandaNow = previewRowsSignature(snap.rows);
              if (tandaNow) {
                diag.pratinjauTerakhirTeks = tandaNow;
                if (tandaNow !== tandaTanganB) diag.pratinjauBerubah = true;
              }
              const segsNow = previewSegmentsFromRows(snap.rows);
              const asN = segsNow.filter((s) => s.role === 'asisten');
              if (asN.length) diag.pratinjauTerakhir = asN[asN.length - 1].text;
              const candB = previewReplyCandidate(segsBaselineB, segsNow, opts.sentText || '');
              if (candB && candB.text) {
                if (candB.text === candBLast) candBStable += 1;
                else { candBLast = candB.text; candBStable = 1; candBKepotong = candB.kepotong; }
                if (candBStable >= 2) {
                  diag.lastRead = candBLast;
                  diag.via = 'pratinjau';
                  diag.pratinjauKepotong = candBKepotong;
                  diag.jalurB = 'aktif — balasan terpanen dari pratinjau daftar obrolan';
                  wdStop();
                  return candBLast;
                }
              } else {
                candBLast = '';
                candBStable = 0;
              }
            }
          }
        }
      }
      // Jalur cadangan: pembaca jangkar (aturan penerimaan 1.0.7 persis).
      const d = await race(this.readReplyDetailed(webview, calib, probe, baselineNodeKey));
      if (d === WATCHDOG) break;
      if (d.lastRead) { diag.lastRead = d.lastRead; diag.via = d.via; }
      if (d.anchorText) { diag.anchorText = d.anchorText; }
      const text = d.text;
      // Panen wajib lolos validasi isi (1.0.4): teks tak masuk akal
      // seperti "0:00" diperlakukan sebagai "belum ada balasan".
      if (text && isPlausibleReply(text) && (d.fresh || text !== baseline)) {
        if (text === anchLast) {
          anchStable += 1;
          if (anchStable >= 2) { wdStop(); return text; }
        } else {
          anchLast = text;
          anchStable = 0;
        }
      }
    }
    diag.signals = this.signalCount(webview) - sig0;
    /*
     * Vonis penutup jalur B (1.0.22): hanya bila jalur B sempat
     * bersenjata dan masih aktif di akhir (tidak memanen, tidak
     * diambil alih jalur A) — bedakan pratinjau BEKU (tanda
     * tangan tidak berubah sama sekali selama polling) dari
     * pratinjau BERGERAK yang segmennya tidak lolos pemicu, agar
     * berkas berikutnya menunjukkan gerak atau diam yang
     * sebenarnya, bukan ketiadaan segmen saja.
     */
    if (jalurBPernahAktif && jalurBAktif) {
      diag.jalurB = diag.pratinjauBerubah
        ? 'aktif — pratinjau BERUBAH selama polling tapi segmen balasan tidak terbentuk (segmen pengguna pemicu / segmen asisten sesudahnya tidak lolos penilaian)'
        : 'aktif — pratinjau TIDAK berubah sama sekali selama polling (beku di baseline; tidak ada segmen balasan yang bisa dinilai)';
    }
    // Catatan watchdog WAJIB terisi di setiap akhir jalur: terpicu
    // (jalur diputus paksa) atau tidak (berakhir dalam batas normal).
    diag.watchdog = watchdogFired
      ? 'watchdog keras memutus jalur tepat pada batas ' + timeout + ' ms (loop polling/skrip guest tidak sehat — ada panggilan guest yang tidak kembali)'
      : 'tidak terpicu — jalur berakhir dalam batas waktu normal';
    wdStop();
    return null;
  }
};

window.Relay = Relay;
