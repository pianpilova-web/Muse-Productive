'use strict';
/*
 * Uji pemanasan + antar-ulang relay (perbaikan 1.0.4) — headless, tanpa
 * Electron. Webview dipalsukan dengan mesin keadaan kecil.
 *
 * Bug 1.0.3 (bukti lapangan Mac pemilik, 2026-12-03 19:43): aplikasi
 * baru dibuka lewat Terminal, belum ada ruang akun yang dibuka sesi
 * itu, lalu "halo" dikirim ke Grup Produksi -> SEMUA antar gagal:
 * 4 anggota "Kolom ketik tidak ditemukan", Manohara
 * "GUEST_VIEW_MANAGER_CALL: Script failed to execute", 0 dari 5
 * menjawab. Akarnya dari kode 1.0.3:
 * - webview anggota baru dibuat di tengah kirimGrup (ensureWebview)
 *   dan halamannya baru mulai memuat;
 * - Relay.waitReady() hanya menunggu dom-ready SATU kali (bahkan
 *   resolve paksa lewat timeout) tanpa pernah memeriksa kolom ketik
 *   kalibrasi benar-benar sudah ada di DOM;
 * - tidak ada percobaan ulang: satu kegagalan antar = langsung gagal.
 * Di 1.0.0 relay jalan karena pemilik sudah membuka tiap ruang akun
 * (login + kalibrasi) sehingga halaman tiap webview sudah termuat.
 *
 * Uji ini membuktikan obat 1.0.4:
 * 1. warmUp menunggu webview yang guest-nya belum siap (probe melempar
 *    error GUEST_VIEW_MANAGER_CALL) sampai kolom ketik muncul.
 * 2. warmUp memuat ulang TEPAT sekali bila kolom tak muncul-muncul,
 *    lalu berhasil sesudah reload.
 * 3. warmUp menyerah dengan jujur (false) bila kolom tidak pernah ada.
 * 4. sendWithRetry: antar pertama gagal (script error / kolom tidak
 *    ditemukan) -> muat ulang + antar ulang -> berhasil.
 * 5. sendWithRetry: tetap gagal sesudah ulang -> error dilempar,
 *    reload tepat sekali, antar tepat dua kali.
 * 6. Regresi sumber: app.js memanaskan + status "Menyiapkan …" +
 *    sendWithRetry; main.js tetap polos ala 1.0.0.
 *
 * BUKTI LAPANGAN KEDUA (19:45, sesudah pemilik membuka semua ruang
 * akun satu-satu): masalahnya lebih dalam dari pemanasan —
 * 7. Skrip suntik 1.0.3 melempar unhandled throw untuk 4 dari 5
 *    anggota ("Script failed to execute, this normally means an error
 *    was thrown") walau halaman sudah termuat: ketiga skrip suntik
 *    tidak punya try/catch sama sekali, querySelector bisa melempar
 *    SyntaxError untuk selector kalibrasi yang tidak valid, deref
 *    .set dari descriptor undefined bisa TypeError, dan setter.call
 *    bisa "Illegal invocation" pada elemen hasil selector posisi.
 *    Uji 9 menjalankan skrip suntik beneran di vm melawan dokumen
 *    palsu yang bermusuhan: hasilnya wajib { ok:false } / '', BUKAN
 *    throw.
 * 8. Mika Tambayong "menjawab" dengan isi "0:00" — pemanen lama
 *    menerima teks apa pun yang beda dari baseline; selector balasan
 *    jalur posisi menunjuk teks durasi media. Uji 7-8 membuktikan
 *    validasi panen: "0:00" tertolak, waitReply mengembalikan null
 *    (anggota dicatat "belum menjawab"), dan balasan asli tetap
 *    diterima sesudah sampah.
 *
 * BUKTI LAPANGAN KETIGA (1.0.4, screenshot pemilik 19:58): kemajuan
 * nyata — error sudah jelas berbahasa Indonesia, panen tervalidasi,
 * status hidup jalan, antar ke Mika BERHASIL — tapi Luna Maya, Ariel
 * Tatum, dan Dian Sastro gagal "Tombol kirim tidak ditemukan": titik
 * kalibrasi tombol kirim mereka (batch kalibrasi awal) tidak ketemu
 * lagi di halaman, sementara Mika yang kalibrasinya paling
 * belakangan justru jalan. Selector tombol kirim kalibrasi rapuh
 * antar sesi/keadaan halaman — tidak boleh jadi jalur utama.
 * 9. (1.0.5) Jalur kirim utama diganti ENTER di kolom ketik: isi
 *    kolom terverifikasi dulu, Enter ditembakkan (skrip KeyboardEvent
 *    + sendInputEvent tepercaya), terkirim dibuktikan verifikasi
 *    (probe lenyap dari kolom). Uji 10-14 membuktikan: Enter dipilih
 *    duluan dan tombol TIDAK disentuh bila Enter berhasil; klik
 *    tombol hanya cadangan saat Enter gagal verifikasi; keduanya
 *    gagal -> error jelas; kalibrasi TANPA titik tombol tetap bisa
 *    mengirim lewat Enter; isi kolom yang tidak cocok dengan pesan
 *    ditolak sebelum pengiriman; skrip Enter/verifikasi tahan error
 *    dan berperilaku benar di dokumen palsu.
 *
 * BUKTI LAPANGAN KEEMPAT (1.0.5, screenshot pemilik 20:22–20:24):
 * jalur KIRIM sembuh — "test" terkirim OTOMATIS ke chat Luna Maya
 * (Enter bekerja, pemilik tidak menyentuh ruang Luna) dan Muse
 * Luna MEMBALAS di ruangnya: "Masih di sini, aman." Tapi balasan
 * itu TIDAK PERNAH muncul di feed grup; ronde berakhir Luna "belum
 * menjawab — tidak terpanen". Akarnya dari kode pembaca lama:
 * uniqueSelector menyusun selector balasan sebagai JALUR POSISI
 * PENUH (rantai nth-of-type dari body) bila elemen yang diklik
 * tidak punya id/data-testid — jalur itu menunjuk TEPAT SATU node
 * (balon era kalibrasi), jadi readLastReplyScript mengembalikan
 * teks balon lama yang sama selamanya (atau '' bila jalurnya
 * berhenti menemukan node sesudah render ulang), dan syarat
 * waitReply (teks !== baseline, baseline dibaca dari node yang
 * sama) tidak pernah bisa terpenuhi.
 * 10. (1.0.6) Pembaca panen pintar berjangkar probe (teks pesan
 *     terkirim): uji 16 mereproduksi bug lama di DOM palsu (pembaca
 *     lama tetap mengembalikan balon kalibrasi sesudah balasan baru
 *     ditambahkan) dan membuktikan pembaca baru memanen balasan
 *     baru lewat tingkat daftar pesan (kasus jalur posisi) maupun
 *     daftar banyak-node (kasus data-testid), balasan yang sama
 *     persis dengan baseline tetap diterima bila posisinya fresh,
 *     dan diagnostik timeout memuat teks terakhir yang terbaca.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const sandbox = { window: {}, setTimeout, clearTimeout, console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8'), sandbox);
const Relay = sandbox.window.Relay;
assert.ok(Relay, 'relay.js harus mengekspor window.Relay');
for (const fn of ['warmUp', 'waitForInput', 'probeInput', 'reloadAndWait', 'sendWithRetry', 'sendMessage', 'pressEnter', 'verifySent', 'probeReplyKind']) {
  assert.strictEqual(typeof Relay[fn], 'function', 'Relay.' + fn + ' harus ada (1.0.4/1.0.5)');
}

const CALIB = { input: '#kolom-ketik', send: '#tombol-kirim', reply: '.balon-balasan' };

/*
 * Webview palsu. behavior.execute(wv, script) memutuskan hasil tiap
 * skrip; skrip dibedakan dari isinya:
 * - probe pemanasan: memuat penanda komentar "mp-probe"
 * - Enter (1.0.5): memuat penanda komentar "mp-enter"
 * - verifikasi terkirim (1.0.5): memuat penanda komentar "mp-verify"
 * - isi kolom: memuat "Kolom ketik tidak ditemukan" (teks error bawaan)
 * - klik kirim: memuat "Tombol kirim tidak ditemukan"
 * sendInputEvent dicatat (input tepercaya jalur Enter lapis kedua).
 * reload() menembakkan dom-ready 5 ms kemudian, seperti webview asli
 * (listener dom-ready di ensureWebview yang memasang dataset.mpReady).
 */
function fakeWebview(execute) {
  const wv = {
    dataset: { mpReady: '1' }, // dom-ready awal dianggap sudah lewat
    listeners: {},
    reloadCount: 0,
    inputEvents: [],
    focusCount: 0,
    focus() { this.focusCount += 1; },    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    reload() {
      this.reloadCount += 1;
      setTimeout(() => {
        this.dataset.mpReady = '1';
        (this.listeners['dom-ready'] || []).forEach((fn) => fn());
      }, 5);
    },
    sendInputEvent(ev) { this.inputEvents.push(ev); },
    executeJavaScript(script) { return execute(this, script); }
  };
  return wv;
}
const isProbe = (s) => s.includes('/*mp-probe*/');
const isEnter = (s) => s.includes('/*mp-enter*/');
const isVerify = (s) => s.includes('/*mp-verify*/');
const isFill = (s) => s.includes('Kolom ketik tidak ditemukan');
const isClick = (s) => s.includes('Tombol kirim tidak ditemukan');

async function main() {
  /* ---------- 1. warmUp menunggu guest yang belum siap ---------- */
  {
    let probes = 0;
    const wv = fakeWebview(async (w, script) => {
      if (isProbe(script)) {
        probes += 1;
        if (probes <= 2) throw new Error("Error invoking remote method 'GUEST_VIEW_MANAGER_CALL': Error: Script failed to execute");
        return probes >= 4; // sekali "belum ada", lalu kolom muncul
      }
      return '';
    });
    const siap = await Relay.warmUp(wv, CALIB, { timeout: 2000, interval: 5 });
    assert.strictEqual(siap, true, 'warmUp harus berhasil begitu kolom ketik muncul');
    assert.strictEqual(wv.reloadCount, 0, 'warmUp tidak boleh reload bila kolom muncul tanpa reload');
    assert.ok(probes >= 4, 'warmUp harus polling berulang, bukan sekali cek');
  }

  /* ---------- 2. warmUp: reload tepat sekali lalu berhasil ---------- */
  {
    const wv = fakeWebview(async (w, script) => {
      if (isProbe(script)) return w.reloadCount > 0; // kolom hanya ada sesudah reload
      return '';
    });
    const siap = await Relay.warmUp(wv, CALIB, { timeout: 60, interval: 5 });
    assert.strictEqual(siap, true, 'warmUp harus berhasil sesudah satu reload');
    assert.strictEqual(wv.reloadCount, 1, 'warmUp hanya boleh memuat ulang tepat satu kali');
  }

  /* ---------- 3. warmUp menyerah dengan jujur ---------- */
  {
    const wv = fakeWebview(async (w, script) => {
      if (isProbe(script)) return false; // kolom tidak pernah muncul (mis. belum login)
      return '';
    });
    const siap = await Relay.warmUp(wv, CALIB, { timeout: 60, interval: 5 });
    assert.strictEqual(siap, false, 'warmUp harus mengembalikan false bila kolom tidak pernah muncul');
    assert.strictEqual(wv.reloadCount, 1, 'warmUp tetap mencoba tepat satu reload sebelum menyerah');
  }

  /* ---------- 4. sendWithRetry: script error -> reload -> berhasil (jalur Enter 1.0.5) ---------- */
  {
    let fills = 0;
    let clicks = 0;
    const wv = fakeWebview(async (w, script) => {
      if (isProbe(script)) return true;
      if (isEnter(script)) return { ok: true };
      if (isVerify(script)) return true;
      if (isFill(script)) {
        fills += 1;
        if (fills === 1) throw new Error("Error invoking remote method 'GUEST_VIEW_MANAGER_CALL': Error: Script failed to execute");
        return { ok: true, value: 'halo' };
      }
      if (isClick(script)) { clicks += 1; return { ok: true }; }
      return '';
    });
    await Relay.sendWithRetry(wv, CALIB, 'halo');
    assert.strictEqual(fills, 2, 'antar harus dicoba dua kali: gagal lalu ulang');
    assert.strictEqual(wv.reloadCount, 1, 'percobaan ulang harus didahului tepat satu reload');
    assert.strictEqual(clicks, 0, 'sesudah reload, jalur Enter yang berhasil — tombol tidak disentuh');
  }

  /* ---------- 5. sendWithRetry: kolom tak ditemukan -> reload -> berhasil; dan gagal total ---------- */
  {
    let fills = 0;
    const wv = fakeWebview(async (w, script) => {
      if (isProbe(script)) return true;
      if (isEnter(script)) return { ok: true };
      if (isVerify(script)) return true;
      if (isFill(script)) {
        fills += 1;
        return fills === 1 ? { ok: false, error: 'Kolom ketik tidak ditemukan. Sudah login? Kalibrasi masih cocok?' } : { ok: true, value: 'halo' };
      }
      if (isClick(script)) return { ok: true };
      return '';
    });
    await Relay.sendWithRetry(wv, CALIB, 'halo');
    assert.strictEqual(fills, 2, 'kegagalan ok:false juga harus memicu antar ulang');
    assert.strictEqual(wv.reloadCount, 1);
  }
  {
    let fills = 0;
    const wv = fakeWebview(async (w, script) => {
      if (isProbe(script)) return true;
      if (isFill(script)) { fills += 1; return { ok: false, error: 'Kolom ketik tidak ditemukan.' }; }
      if (isClick(script)) return { ok: true };
      return '';
    });
    await assert.rejects(() => Relay.sendWithRetry(wv, CALIB, 'halo'), /Kolom ketik tidak ditemukan/,
      'gagal sesudah ulang harus melempar error pertama');
    assert.strictEqual(fills, 2, 'antar total tepat dua kali, tidak lebih');
    assert.strictEqual(wv.reloadCount, 1, 'reload total tepat satu kali, tidak lebih');
  }

  /* ---------- 6. Regresi sumber ---------- */
  const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const relayJs = fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');

  assert.ok(relayJs.includes('async warmUp('), 'relay.js harus punya warmUp');
  assert.ok(relayJs.includes('async sendWithRetry('), 'relay.js harus punya sendWithRetry');
  assert.ok(relayJs.includes('async waitForInput('), 'relay.js harus punya waitForInput (polling kolom ketik)');
  assert.ok(relayJs.includes('delete webview.dataset.mpReady'), 'reload harus mereset flag mpReady, kalau tidak waitReady langsung resolve');

  // 1.0.5: jalur Enter + verifikasi + deteksi voice note.
  assert.ok(relayJs.includes('function enterScript('), 'relay.js harus punya enterScript (jalur Enter 1.0.5)');
  assert.ok(relayJs.includes('function verifySentScript('), 'relay.js harus punya verifySentScript (verifikasi terkirim 1.0.5)');
  assert.ok(relayJs.includes('function replyKindScript('), 'relay.js harus punya replyKindScript (deteksi voice note 1.0.5)');
  assert.ok(relayJs.includes('async probeReplyKind('), 'relay.js harus punya probeReplyKind');
  assert.ok(relayJs.includes('async pressEnter('), 'relay.js harus punya pressEnter');
  assert.ok(relayJs.includes('sendInputEvent'), 'pressEnter harus memakai input tepercaya sendInputEvent sebagai lapis kedua');
  assert.ok(relayJs.includes('value: String(el.value'), 'fillInputScript harus mengembalikan isi elemen untuk verifikasi pengisian (1.0.5)');
  const sendBody = relayJs.slice(relayJs.indexOf('async sendMessage('), relayJs.indexOf('async probeInput('));
  assert.ok(sendBody.includes('this.pressEnter'), 'sendMessage harus menekan Enter sebagai jalur utama');
  assert.ok(sendBody.indexOf('this.pressEnter') < sendBody.indexOf('clickScript(calib.send'), 'Enter WAJIB dicoba sebelum klik tombol kalibrasi (tombol hanya cadangan)');
  assert.ok(sendBody.includes('typeof filled.value'), 'sendMessage harus memverifikasi isi kolom sesudah pengisian');

  const kirimStart = appJs.indexOf('async function kirimGrup()');
  const kirimBody = appJs.slice(kirimStart, appJs.indexOf('async function jalankanRondeDiskusi('));
  assert.ok(kirimBody.includes("'Menyiapkan ' + m.name + '…'"), 'status hidup harus menampilkan tahap pemanasan "Menyiapkan …"');
  assert.ok(kirimBody.includes('await Relay.warmUp(wv, calib'), 'ronde utama wajib memanaskan webview sebelum mengantar (perilaku versi yang terbukti mengantar, dikembalikan 1.0.15)');
  assert.ok(kirimBody.includes('await Relay.sidikJariUntukPanen(wv, calib'), 'ronde utama wajib menyiapkan sidik jari untuk panen sebelum mengantar (1.0.15 — penyiapan penjaga panen, BUKAN gerbang)');
  assert.ok(!kirimBody.includes('Relay.ensureFingerprintConversation'), 'gerbang sidik jari 1.0.14 TIDAK boleh ada lagi di jalur antar — ia menahan pengiriman ke kelima akun di lapangan (1.0.15)');
  assert.ok(!kirimBody.includes('belum ada sidik jari percakapan — buka chat relay'), 'vonis gerbang 1.0.14 yang melempar sebelum kirim harus sudah dibuang dari jalur antar (1.0.15)');
  // REVISI TERBUKA (1.0.24): pesan utama kini diantar sebagai
  // antarText — yang adalah relayText PERSIS bila router grup
  // mati, dan relayText berlabel pengirim bila router menyala
  // (definisinya dinilai di baris berikutnya + test/router.test.js).
  assert.ok(kirimBody.includes('await Relay.sendWithRetry(wv, calib, antarText)'), 'pesan utama harus diantar lewat sendWithRetry');
  assert.ok(kirimBody.includes("const antarText = routerAktif(g) ? routerLabelPesan(g.name, 'Pian', relayText) : relayText;"), 'antarText harus = relayText persis saat router mati, berlabel saat router menyala');
  assert.ok(kirimBody.includes('Pesan gagal diantar ke '), 'catatan gagal menetap di feed (perilaku 1.0.3) harus dipertahankan');
  // 1.0.5: voice note dibedakan dari "belum menjawab".
  assert.ok(kirimBody.includes('Relay.probeReplyKind'), 'ronde utama wajib memeriksa jenis balasan sebelum mencatat belum menjawab');
  assert.ok(kirimBody.includes('menjawab dengan voice note — teksnya tidak bisa dipanen; minta dia menjawab teks'), 'catatan feed voice note harus jujur sesuai rumusan 1.0.5');
  assert.ok(kirimBody.includes("jenis === 'voice'"), 'cabang voice note harus ada di jalur balasan kosong');

  const diskusiBody = appJs.slice(appJs.indexOf('async function jalankanRondeDiskusi('));
  assert.ok(diskusiBody.includes('await Relay.sidikJariUntukPanen(wv, calib'), 'ronde diskusi juga menyiapkan sidik jari untuk panen (1.0.15 — bukan gerbang)');
  assert.ok(!diskusiBody.includes('Relay.ensureFingerprintConversation'), 'ronde diskusi juga tidak boleh melewati gerbang sidik jari lagi (1.0.15)');
  assert.ok(diskusiBody.includes('await Relay.sendWithRetry(wv, calib, prompt)'), 'ronde diskusi juga wajib sendWithRetry');

  // 1.0.5: suara notifikasi — pemicu grup + diskusi + pengawas personal.
  const htmlSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  assert.ok(htmlSrc.includes('id="btn-notif"'), 'header grup harus punya saklar suara #btn-notif');
  assert.ok(appJs.includes('function bunyiNotif('), 'app.js harus punya bunyiNotif');
  assert.ok(appJs.includes('NOTIF_COOLDOWN_MS'), 'bunyi notifikasi harus punya cooldown anti-beruntun');
  assert.ok(appJs.includes('notifSound !== false'), 'suara awalnya NYALA (hanya false eksplisit yang mematikan), tersimpan di settings file data yang sama');
  assert.ok(kirimBody.includes('bunyiNotif()'), 'balasan ronde utama yang masuk feed grup harus membunyikan notifikasi');
  assert.ok(diskusiBody.includes('bunyiNotif()'), 'tanggapan diskusi yang masuk feed harus membunyikan notifikasi');
  assert.ok(appJs.includes('async function pollRuangPersonal('), 'pengawas balasan baru ruang personal harus ada');
  assert.ok(appJs.includes('pollRuangPersonal().catch'), 'pengawas personal harus dijalankan berkala (setInterval di init)');
  assert.ok(appJs.includes('personalSeen[m.id] = reply'), 'panen grup harus menyinkronkan baseline pengawas personal supaya tidak dobel bunyi');

  const mainCodeOnly = mainJs.split('\n').filter((l) => !/^\s*(\*|\/\/)/.test(l)).join('\n');
  for (const token of ['show: false', 'show:false', 'ready-to-show', 'muse-productive-startup.log', 'setTimeout']) {
    assert.ok(!mainCodeOnly.includes(token), 'REGRESI STARTUP: main.js harus tetap polos ala 1.0.0, dilarang: ' + token);
  }

  /* ---------- 7. Validasi panen: "0:00" dan sampah UI tertolak ---------- */
  assert.strictEqual(Relay.isPlausibleReply('0:00'), false, '"0:00" (teks durasi media) harus tertolak');
  assert.strictEqual(Relay.isPlausibleReply('12:34'), false, 'pola waktu harus tertolak');
  assert.strictEqual(Relay.isPlausibleReply('1:02:03'), false, 'pola durasi panjang harus tertolak');
  assert.strictEqual(Relay.isPlausibleReply(''), false, 'teks kosong tertolak');
  assert.strictEqual(Relay.isPlausibleReply('   '), false, 'spasi saja tertolak');
  assert.strictEqual(Relay.isPlausibleReply('ok'), false, 'terlalu pendek tertolak');
  assert.strictEqual(Relay.isPlausibleReply('100%'), false, 'angka UI saja tertolak');
  assert.strictEqual(Relay.isPlausibleReply('12.500'), false, 'angka UI saja tertolak');
  assert.strictEqual(Relay.isPlausibleReply('Oke'), true, 'balasan pendek berhuruf diterima');
  assert.strictEqual(Relay.isPlausibleReply('Siap, sudah kuperiksa datanya dan angkanya cocok.'), true, 'kalimat balasan normal diterima');
  assert.ok(relayJs.includes('function isPlausibleReply('), 'relay.js harus punya isPlausibleReply');
  assert.ok(relayJs.includes('isPlausibleReply(text)'), 'waitReply wajib memakai validasi panen');

  /* ---------- 8. waitReply: sampah menetap -> null; sampah lalu balasan asli -> diterima ---------- */
  const isRead = (s) => s.includes('querySelectorAll');
  {
    const wv = fakeWebview(async (w, script) => (isRead(script) ? '0:00' : ''));
    const hasil = await Relay.waitReply(wv, CALIB, { baseline: '', timeout: 300, interval: 10 });
    assert.strictEqual(hasil, null, 'panen "0:00" menetap harus berakhir null (anggota dicatat belum menjawab), bukan dipasang sebagai balasan');
  }
  {
    const ASLI = 'Siap, dari sisi QC angka benchmark-nya sudah cocok.';
    const antre = ['0:00', '0:00', ASLI, ASLI, ASLI, ASLI];
    const wv = fakeWebview(async (w, script) => (isRead(script) ? (antre.length ? antre.shift() : ASLI) : ''));
    const hasil = await Relay.waitReply(wv, CALIB, { baseline: '', timeout: 5000, interval: 10 });
    assert.strictEqual(hasil, ASLI, 'sesudah sampah "0:00", balasan asli yang stabil harus diterima');
  }

  /* ---------- 9. Skrip suntik TAHAN error: dokumen bermusuhan -> { ok:false } / '', bukan throw ---------- */
  const sb = { window: {}, setTimeout, clearTimeout, console };
  vm.createContext(sb);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8') +
    '\n;window.__b = { fillInputScript, clickScript, readLastReplyScript, enterScript, verifySentScript, replyKindScript };',
    sb
  );
  const B = sb.window.__b;
  assert.ok(B && typeof B.fillInputScript === 'function', 'pembangun skrip suntik harus bisa diakses untuk uji');
  const runInPage = (script, page) => {
    const ctx = Object.assign({ console }, page);
    vm.createContext(ctx);
    return vm.runInContext(script, ctx);
  };
  class FakeEvent { constructor(type) { this.type = type; } }

  // 9a. querySelector melempar SyntaxError (selector kalibrasi tidak valid).
  const docKacau = {
    querySelector() { throw new SyntaxError("'x' is not a valid selector"); },
    querySelectorAll() { throw new SyntaxError("'x' is not a valid selector"); }
  };
  const rIsi = runInPage(B.fillInputScript('#rusak', 'halo'), { document: docKacau, window: {}, Event: FakeEvent });
  assert.strictEqual(rIsi.ok, false, 'selector rusak harus menghasilkan ok:false, bukan throw');
  assert.ok(/tidak valid/.test(rIsi.error), 'pesan gagal harus jelas menyebut selector tidak valid');
  const rKlik = runInPage(B.clickScript('#rusak'), { document: docKacau, window: {}, Event: FakeEvent });
  assert.strictEqual(rKlik.ok, false, 'klik kirim dengan selector rusak harus ok:false, bukan throw');
  const rBaca = runInPage(B.readLastReplyScript('.rusak'), { document: docKacau, window: {}, Event: FakeEvent });
  assert.strictEqual(rBaca, '', 'baca balasan dengan selector rusak harus mengembalikan string kosong, bukan throw');

  // 9b. TEXTAREA tanpa descriptor 'value' di prototipenya (deref .set = jalur TypeError lama).
  function TAanpaSetter() {}
  const elTa = { tagName: 'TEXTAREA', focus() {}, dispatchEvent() { return true; } };
  const docTa = { querySelector() { return elTa; } };
  const rTa = runInPage(B.fillInputScript('#kolom', 'halo'), {
    document: docTa, Event: FakeEvent,
    window: { HTMLTextAreaElement: TAanpaSetter, HTMLInputElement: TAanpaSetter }
  });
  assert.strictEqual(rTa.ok, false, 'descriptor value hilang harus ok:false, bukan TypeError');
  assert.ok(/setter/.test(rTa.error), 'pesan gagal harus menyebut setter tidak tersedia');

  // 9c. Jalur sehat tetap bekerja: TEXTAREA asli dengan setter.
  function TABenar() {}
  Object.defineProperty(TABenar.prototype, 'value', { set(v) { this.__v = v; } });
  const elOk = { tagName: 'TEXTAREA', focus() {}, dispatchEvent() { return true; } };
  const rOk = runInPage(B.fillInputScript('#kolom', 'halo'), {
    document: { querySelector() { return elOk; } }, Event: FakeEvent,
    window: { HTMLTextAreaElement: TABenar, HTMLInputElement: TABenar }
  });
  assert.strictEqual(rOk.ok, true, 'pengisian sehat harus tetap ok:true');
  assert.strictEqual(elOk.__v, 'halo', 'teks harus benar-benar tertulis lewat setter');

  // 9d. Jalur sehat contenteditable (execCommand insertText).
  const elCe = { tagName: 'DIV', focus() {}, dispatchEvent() { return true; }, innerText: '' };
  const docCe = {
    querySelector() { return elCe; },
    execCommand(cmd) { return cmd === 'insertText'; }
  };
  const rCe = runInPage(B.fillInputScript('#kolom', 'halo'), { document: docCe, window: {}, Event: FakeEvent });
  assert.strictEqual(rCe.ok, true, 'pengisian contenteditable sehat harus ok:true');

  /* ---------- 9e. Skrip Enter (1.0.5): tahan error + rangkaian tombol benar ---------- */
  class FakeKB {
    constructor(type, opts) { this.type = type; Object.assign(this, opts || {}); }
  }
  const rEnterKacau = runInPage(B.enterScript('#rusak'), { document: docKacau, window: {}, KeyboardEvent: FakeKB });
  assert.strictEqual(rEnterKacau.ok, false, 'skrip Enter dengan selector rusak harus ok:false, bukan throw');
  const elEnter = { tagName: 'DIV', focus() {}, events: [], dispatchEvent(ev) { this.events.push(ev); return true; } };
  const rEnter = runInPage(B.enterScript('#kolom'), {
    document: { querySelector() { return elEnter; } }, window: {}, KeyboardEvent: FakeKB
  });
  assert.strictEqual(rEnter.ok, true, 'skrip Enter sehat harus ok:true');
  assert.deepStrictEqual(elEnter.events.map((e) => e.type), ['keydown', 'keypress', 'keyup'], 'rangkaian Enter harus keydown/keypress/keyup');
  assert.ok(elEnter.events.every((e) => e.key === 'Enter' && e.keyCode === 13), 'semua event harus Enter (keyCode 13)');

  /* ---------- 9f. Skrip verifikasi terkirim (1.0.5): arbiter yang benar ---------- */
  const pageVerify = (el, bodyText) => ({
    document: { querySelector() { return el; }, body: { innerText: bodyText } },
    window: {}
  });
  // Teks masih di kolom -> belum terkirim.
  assert.strictEqual(
    runInPage(B.verifySentScript('#kolom', 'halo'), pageVerify({ tagName: 'DIV', innerText: 'halo' }, 'halo')),
    false, 'probe masih di kolom harus terbaca BELUM terkirim');
  // Kolom kosong + teks tampil sebagai pesan -> terkirim.
  assert.strictEqual(
    runInPage(B.verifySentScript('#kolom', 'halo'), pageVerify({ tagName: 'DIV', innerText: '' }, 'halo')),
    true, 'kolom kosong + pesan tampil harus terbaca terkirim');
  // Kolom kosong kembali walau badan tidak memuat probe -> terkirim.
  assert.strictEqual(
    runInPage(B.verifySentScript('#kolom', 'halo'), pageVerify({ tagName: 'TEXTAREA', value: '' }, '')),
    true, 'kolom kosong kembali harus terbaca terkirim');
  // TEXTAREA masih berisi teks -> belum terkirim.
  assert.strictEqual(
    runInPage(B.verifySentScript('#kolom', 'halo'), pageVerify({ tagName: 'TEXTAREA', value: 'halo' }, '')),
    false, 'textarea masih berisi probe harus terbaca BELUM terkirim');
  // Dokumen bermusuhan -> false, bukan throw.
  assert.strictEqual(
    runInPage(B.verifySentScript('#kolom', 'halo'), { document: { querySelector() { throw new Error('kacau'); }, body: null }, window: {} }),
    false, 'verifikasi melawan dokumen bermusuhan harus false, bukan throw');

  /* ---------- 9g. Skrip deteksi voice note (1.0.5): balon + tanda level halaman ---------- */
  const nodeVn = (innerText, audio, btn) => ({
    innerText,
    querySelector(sel) {
      if (sel.includes('audio')) return audio ? {} : null;
      if (sel.includes('button')) return btn ? {} : null;
      return null;
    }
  });
  // Dokumen palsu untuk klasifikasi: querySelectorAll = balon balasan;
  // querySelector dokumen membedakan selector kolom ketik kalibrasi,
  // selector waveform/audio, dan selector tombol perekam.
  const pageKind = (nodes, opts) => {
    const o = opts || {};
    return {
      document: {
        querySelectorAll() { return nodes; },
        querySelector(sel) {
          if (sel === '#kolom-ketik') return o.inputEl || null;
          if (sel.includes('waveform')) return o.wave ? {} : null;
          if (sel.includes('berhenti')) return o.rec ? {} : null;
          return null;
        }
      },
      window: {}
    };
  };
  const INPUT_TEKSTUAL = { tagName: 'TEXTAREA', isContentEditable: false };
  assert.strictEqual(
    runInPage(B.replyKindScript('.balon', '#kolom-ketik'), pageKind([nodeVn('0:00', true, false)], { inputEl: INPUT_TEKSTUAL })),
    'voice', 'balon berisi elemen audio harus terdeteksi voice note');
  assert.strictEqual(
    runInPage(B.replyKindScript('.balon', '#kolom-ketik'), pageKind([nodeVn('0:00', false, true)], { inputEl: INPUT_TEKSTUAL })),
    'voice', 'balon teks-durasi + tombol pemutar harus terdeteksi voice note');
  assert.strictEqual(
    runInPage(B.replyKindScript('.balon', '#kolom-ketik'), pageKind([nodeVn('Siap, sudah kuperiksa datanya.', false, false)], { inputEl: INPUT_TEKSTUAL })),
    'text', 'balon teks biasa harus terdeteksi text');
  assert.strictEqual(
    runInPage(B.replyKindScript('.balon', '#kolom-ketik'), pageKind([nodeVn('Balasan lama.', false, false), nodeVn('0:00', true, false)], { inputEl: INPUT_TEKSTUAL })),
    'voice', 'balon TERAKHIR yang menentukan: teks lama + voice note baru = voice');
  // Bukti lapangan 20:06: balasan suara muncul sebagai bar waveform di
  // area composer, BUKAN balon — balon terakhir yang cocok selector
  // hanyalah teks lama. Tanda waveform di halaman harus menang.
  assert.strictEqual(
    runInPage(B.replyKindScript('.balon', '#kolom-ketik'), pageKind([nodeVn('Balasan lama.', false, false)], { inputEl: INPUT_TEKSTUAL, wave: true })),
    'voice', 'elemen waveform di halaman (balasan suara di luar balon) harus terdeteksi voice');
  // Composer berupa bar perekam: elemen kalibrasi BUKAN kolom teks +
  // ada tombol berhenti/hapus rekaman -> percakapan suara.
  assert.strictEqual(
    runInPage(B.replyKindScript('.balon', '#kolom-ketik'), pageKind([], { inputEl: { tagName: 'DIV', isContentEditable: false }, rec: true })),
    'voice', 'composer bar perekam (elemen kalibrasi bukan teks + tombol perekam) harus terdeteksi voice');
  // Penjaga false-positive: chat teks yang sedang menjawab punya
  // tombol stop juga — tapi kolom ketiknya textarea beneran, jadi
  // TIDAK boleh terbaca voice.
  assert.strictEqual(
    runInPage(B.replyKindScript('.balon', '#kolom-ketik'), pageKind([], { inputEl: INPUT_TEKSTUAL, rec: true })),
    'none', 'tombol stop pada chat teks (kolom textarea asli) TIDAK boleh terbaca voice');
  assert.strictEqual(
    runInPage(B.replyKindScript('.balon', '#kolom-ketik'), { document: docKacau, window: {} }),
    'none', 'deteksi voice note melawan dokumen bermusuhan harus none, bukan throw');

  /* ---------- 10. (1.0.5) Enter dipilih duluan; tombol TIDAK disentuh ---------- */
  {
    let clicks = 0;
    let enters = 0;
    const wv = fakeWebview(async (w, script) => {
      if (isEnter(script)) { enters += 1; return { ok: true }; }
      if (isVerify(script)) return true;
      if (isFill(script)) return { ok: true, value: 'halo' };
      if (isClick(script)) { clicks += 1; return { ok: false, error: 'Tombol kirim tidak ditemukan.' }; }
      return '';
    });
    await Relay.sendMessage(wv, CALIB, 'halo');
    assert.strictEqual(enters, 1, 'Enter harus ditembakkan tepat sekali sebagai jalur utama');
    assert.strictEqual(clicks, 0, 'tombol kirim TIDAK boleh disentuh bila Enter terbukti mengirim (persis kegagalan 19:58)');
    assert.deepStrictEqual(wv.inputEvents.map((e) => e.type), ['keyDown', 'keyUp'], 'input tepercaya Enter (keyDown+keyUp) harus ikut ditembakkan');
  }

  /* ---------- 11. (1.0.5) Enter gagal verifikasi -> klik tombol jadi cadangan ---------- */
  {
    let clicks = 0;
    let clicked = false;
    const wv = fakeWebview(async (w, script) => {
      if (isEnter(script)) return { ok: true };
      if (isVerify(script)) return clicked; // terkirim hanya sesudah klik cadangan
      if (isFill(script)) return { ok: true, value: 'halo' };
      if (isClick(script)) { clicks += 1; clicked = true; return { ok: true }; }
      return '';
    });
    await Relay.sendMessage(wv, CALIB, 'halo', { enterVerifyTimeout: 60, clickVerifyTimeout: 1000, verifyInterval: 10 });
    assert.strictEqual(clicks, 1, 'klik cadangan tepat sekali sesudah Enter gagal verifikasi');
  }

  /* ---------- 12. (1.0.5) Enter + tombol sama-sama gagal -> error jelas ---------- */
  {
    let clicks = 0;
    const wv = fakeWebview(async (w, script) => {
      if (isEnter(script)) return { ok: true };
      if (isVerify(script)) return false; // tidak pernah terkirim
      if (isFill(script)) return { ok: true, value: 'halo' };
      if (isClick(script)) { clicks += 1; return { ok: true }; }
      return '';
    });
    await assert.rejects(
      () => Relay.sendMessage(wv, CALIB, 'halo', { enterVerifyTimeout: 60, clickVerifyTimeout: 60, verifyInterval: 10 }),
      /Pesan tidak terkirim/, 'keduanya gagal harus melempar error yang jelas');
    assert.strictEqual(clicks, 1, 'cadangan tetap dicoba tepat sekali sebelum menyerah');
  }
  {
    // Varian persis bukti 19:58: tombolnya sendiri tidak ditemukan.
    const wv = fakeWebview(async (w, script) => {
      if (isEnter(script)) return { ok: true };
      if (isVerify(script)) return false;
      if (isFill(script)) return { ok: true, value: 'halo' };
      if (isClick(script)) return { ok: false, error: 'Tombol kirim tidak ditemukan.' };
      return '';
    });
    await assert.rejects(
      () => Relay.sendMessage(wv, CALIB, 'halo', { enterVerifyTimeout: 60, verifyInterval: 10 }),
      /Tombol kirim tidak ditemukan/, 'error cadangan harus meneruskan pesan jelasnya');
  }

  /* ---------- 13. (1.0.5) Kalibrasi TANPA titik tombol tetap bisa mengirim ---------- */
  {
    const TANPA_TOMBOL = { input: '#kolom-ketik', reply: '.balon-balasan' };
    let clicks = 0;
    const wv = fakeWebview(async (w, script) => {
      if (isEnter(script)) return { ok: true };
      if (isVerify(script)) return true;
      if (isFill(script)) return { ok: true, value: 'halo' };
      if (isClick(script)) { clicks += 1; return { ok: true }; }
      return '';
    });
    await Relay.sendMessage(wv, TANPA_TOMBOL, 'halo'); // tidak boleh throw walau calib.send tidak ada
    assert.strictEqual(clicks, 0, 'tanpa titik tombol pun Enter harus cukup');
  }
  {
    const TANPA_TOMBOL = { input: '#kolom-ketik', reply: '.balon-balasan' };
    const wv = fakeWebview(async (w, script) => {
      if (isEnter(script)) return { ok: true };
      if (isVerify(script)) return false;
      if (isFill(script)) return { ok: true, value: 'halo' };
      return '';
    });
    await assert.rejects(
      () => Relay.sendMessage(wv, TANPA_TOMBOL, 'halo', { enterVerifyTimeout: 60, verifyInterval: 10 }),
      /tidak punya titik tombol kirim/, 'tanpa cadangan + Enter gagal harus jujur menyebut tidak ada titik tombol');
  }

  /* ---------- 14. (1.0.5) Isi kolom tidak cocok -> ditolak sebelum Enter ---------- */
  {
    let enters = 0;
    const wv = fakeWebview(async (w, script) => {
      if (isEnter(script)) { enters += 1; return { ok: true }; }
      if (isVerify(script)) return true;
      if (isFill(script)) return { ok: true, value: 'teks yang sama sekali lain' };
      return '';
    });
    await assert.rejects(() => Relay.sendMessage(wv, CALIB, 'halo'), /tidak cocok dengan pesan/);
    assert.strictEqual(enters, 0, 'isi kolom tidak cocok -> Enter tidak boleh ditembakkan');
  }

  /* ---------- 15. (1.0.5) probeReplyKind: voice / text / none, tahan error ---------- */
  const isReplyKind = (s) => s.includes('/*mp-replykind*/');
  {
    const wv = fakeWebview(async (w, script) => (isReplyKind(script) ? 'voice' : ''));
    assert.strictEqual(await Relay.probeReplyKind(wv, CALIB), 'voice', 'balasan voice note harus terbaca voice');
  }
  {
    const wv = fakeWebview(async (w, script) => (isReplyKind(script) ? 'text' : ''));
    assert.strictEqual(await Relay.probeReplyKind(wv, CALIB), 'text', 'balasan teks harus terbaca text');
  }
  {
    const wv = fakeWebview(async (w, script) => (isReplyKind(script) ? 'entah' : ''));
    assert.strictEqual(await Relay.probeReplyKind(wv, CALIB), 'none', 'jawaban skrip yang tidak dikenal harus dibaca none');
  }
  {
    const wv = fakeWebview(async () => { throw new Error("Error invoking remote method 'GUEST_VIEW_MANAGER_CALL'"); });
    assert.strictEqual(await Relay.probeReplyKind(wv, CALIB), 'none', 'error guest harus dibaca none, bukan throw');
  }

  /* ---------- 16. (1.0.6) Panen pintar: reproduksi bug jalur posisi + obatnya ---------- */
  for (const fn of ['readReplyDetailed']) {
    assert.strictEqual(typeof Relay[fn], 'function', 'Relay.' + fn + ' harus ada (1.0.6)');
  }
  assert.ok(Relay.lastHarvestDiag && typeof Relay.lastHarvestDiag === 'object', 'Relay.lastHarvestDiag harus ada (1.0.6)');
  assert.ok(relayJs.includes('function readReplySmartScript('), 'relay.js harus punya readReplySmartScript (pembaca panen pintar 1.0.6)');
  assert.ok(relayJs.includes('/*mp-harvest*/'), 'skrip panen pintar harus punya penanda /*mp-harvest*/');
  // REVISI TERBUKA (1.0.24): sentText kini antarText — teks yang
  // BENAR-BENAR terkirim (relayText persis saat router mati;
  // berlabel pengirim saat router menyala), jadi jangkar probe
  // tetap menunjuk teks yang ada di halaman anggota.
  assert.ok(kirimBody.includes('sentText: antarText'), 'ronde utama wajib meneruskan sentText ke waitReply (jangkar probe 1.0.6)');
  assert.ok(kirimBody.includes('sentText: m.persona'), 'ronde persona wajib meneruskan sentText ke waitReply');
  assert.ok(kirimBody.includes('diag: lane.diag'), 'waitReply ronde utama wajib diberi diag PER JALUR (ronde paralel 1.0.7: diag bersama bisa tertimpa jalur lain)');
  assert.ok(kirimBody.includes('const diagPanen = lane.diag || {};'), 'catatan timeout ronde utama wajib membaca diagnostik panen jalurnya sendiri');
  assert.ok(relayJs.includes('opts.diag'), 'waitReply harus mendukung opts.diag per pemanggil (1.0.7)');
  assert.ok(relayJs.includes('async readBaseline('), 'relay.js harus punya readBaseline atomik teks+kunci node (1.0.7)');
  assert.ok(kirimBody.includes('Pemanen terakhir membaca dari halamannya'), 'catatan timeout wajib menyebut teks terakhir yang terbaca pemanen');
  assert.ok(kirimBody.includes('Pemanen tidak membaca balon apa pun dari halamannya'), 'catatan timeout wajib jujur bila pemanen tidak membaca balon apa pun');
  assert.ok(diskusiBody.includes('sentText: prompt'), 'ronde diskusi wajib meneruskan sentText ke waitReply');

  // DOM palsu meniru ruang Luna pada bukti 20:22: daftar pesan berisi
  // balon pemilik + balon Muse bergantian; kalibrasi mengklik
  // paragraf di dalam balon Muse PERTAMA, dan uniqueSelector
  // menghasilkan jalur posisi ke node itu persis.
  const sb3 = { window: {}, setTimeout, clearTimeout, console };
  vm.createContext(sb3);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8') +
    '\n;window.__b = { readLastReplyScript, readReplySmartScript };',
    sb3
  );
  const B3 = sb3.window.__b;
  function fakeEl(tag, ownText, children) {
    const n = { tagName: tag, children: [], parentElement: null };
    Object.defineProperty(n, 'innerText', {
      get() {
        const parts = [];
        if (ownText) parts.push(ownText);
        for (const c of n.children) { const t = c.innerText; if (t) parts.push(t); }
        return parts.join('\n');
      }
    });
    (children || []).forEach((c) => { c.parentElement = n; n.children.push(c); });
    return n;
  }
  const TEKS_PERSONA = 'Halo! Perkenalan dulu: di tim kami, nama kamu Luna Maya dan peranmu Riset & angka.';
  const TEKS_ASST1 = 'Siap, halo! Aku Luna Maya, bagian Riset & angka.';
  const TEKS_ASST2 = 'Siap, sudah dicatat! Aku Luna Maya, Riset & angka. Tinggal kirim topiknya aja.';
  const TEKS_BALASAN = 'Masih di sini, aman.';
  const pPersona = fakeEl('P', TEKS_PERSONA);
  const userB1 = fakeEl('DIV', '', [pPersona]);
  const pAsst1 = fakeEl('P', TEKS_ASST1);
  const asstB1 = fakeEl('DIV', '', [pAsst1]);
  const pAsst2 = fakeEl('P', TEKS_ASST2);
  const asstB2 = fakeEl('DIV', '', [pAsst2]);
  const listPesan = fakeEl('DIV', '', [userB1, asstB1, asstB2]);
  fakeEl('BODY', '', [listPesan]); // induk tertinggi (parentElement list terpasang)
  const SEL_POSISI = 'body > div > div:nth-of-type(2) > p'; // jalur posisi hasil uniqueSelector
  const docPosisi = { querySelectorAll(sel) { return sel === SEL_POSISI ? [pAsst1] : []; } };
  const runSmart = (script, doc) => {
    const ctx = { document: doc, window: {}, console };
    vm.createContext(ctx);
    return vm.runInContext(script, ctx);
  };

  // 16a. Sebelum pesan baru: pembaca lama dan pintar sama-sama membaca balon jangkar.
  assert.strictEqual(runSmart(B3.readLastReplyScript(SEL_POSISI), docPosisi), TEKS_ASST1,
    'pembaca lama membaca balon yang diklik saat kalibrasi');
  const sblm = runSmart(B3.readReplySmartScript(SEL_POSISI, 'test'), docPosisi);
  assert.strictEqual(sblm.text, TEKS_ASST1, 'sebelum pesan terkirim, pembaca pintar membaca jangkar');
  assert.strictEqual(sblm.fresh, false, 'belum ada balasan fresh sebelum pengiriman');

  // Pemilik mengirim "test" dari grup; Muse Luna membalas di ruangnya.
  const pTest = fakeEl('P', 'test');
  const userB2 = fakeEl('DIV', '', [pTest]);
  userB2.parentElement = listPesan; listPesan.children.push(userB2);
  const pBalas = fakeEl('P', TEKS_BALASAN);
  const asstB3 = fakeEl('DIV', '', [pBalas]);
  asstB3.parentElement = listPesan; listPesan.children.push(asstB3);

  // 16b. REPRODUKSI BUG: pembaca lama tetap mengembalikan balon
  // kalibrasi — balasan baru tidak pernah terbaca (persis timeout
  // panen bukti 20:22, karena baseline dibaca dari node yang sama).
  assert.strictEqual(runSmart(B3.readLastReplyScript(SEL_POSISI), docPosisi), TEKS_ASST1,
    'BUG LAMA: sesudah balasan baru muncul pun pembaca lama tetap membaca balon era kalibrasi');

  // 16c. OBAT: pembaca pintar naik ke tingkat daftar pesan lewat
  // jangkar probe "test" dan memanen balasan barunya.
  const ssudah = runSmart(B3.readReplySmartScript(SEL_POSISI, 'test'), docPosisi);
  assert.strictEqual(ssudah.text, TEKS_BALASAN, 'pembaca pintar harus memanen balasan baru "Masih di sini, aman."');
  assert.strictEqual(ssudah.via, 'list', 'jalur panen kasus jalur posisi harus via daftar pesan');
  assert.strictEqual(ssudah.fresh, true, 'balasan sesudah probe harus fresh');
  assert.strictEqual(ssudah.lastRead, TEKS_BALASAN, 'lastRead harus memuat balasan yang terbaca');
  // Balasan pendek wajar lolos validasi panen (syarat bukti: 20 karakter).
  assert.strictEqual(Relay.isPlausibleReply(TEKS_BALASAN), true, '"Masih di sini, aman." harus lolos filter isPlausibleReply');

  // 16d. Kasus banyak-node (selector data-testid bersama): pesan
  // pemilik sendiri TIDAK kepanen; sebelum balasan datang, yang
  // terbaca balasan sebelumnya dengan lastRead = pesan pemilik.
  const docMulti = { querySelectorAll(sel) { return sel === '[data-testid="balon"]' ? [userB1, asstB1, asstB2, userB2] : []; } };
  const mSblm = runSmart(B3.readReplySmartScript('[data-testid="balon"]', 'test'), docMulti);
  assert.strictEqual(mSblm.text, TEKS_ASST2, 'sebelum balasan datang, pembaca multi membaca balasan sebelumnya, bukan pesan pemilik');
  assert.strictEqual(mSblm.fresh, false, 'belum ada balasan fresh pada kasus multi sebelum balasan datang');
  assert.strictEqual(mSblm.lastRead, 'test', 'lastRead kasus multi harus menunjukkan ekor percakapan = pesan pemilik sendiri');
  const docMulti2 = { querySelectorAll(sel) { return sel === '[data-testid="balon"]' ? [userB1, asstB1, asstB2, userB2, asstB3] : []; } };
  const mSudah = runSmart(B3.readReplySmartScript('[data-testid="balon"]', 'test'), docMulti2);
  assert.strictEqual(mSudah.text, TEKS_BALASAN, 'kasus multi: balasan sesudah probe harus terpanen');
  assert.strictEqual(mSudah.fresh, true, 'kasus multi: balasan sesudah probe harus fresh');

  // 16e. Selector tidak menemukan apa pun -> via 'none', teks kosong.
  const sNone = runSmart(B3.readReplySmartScript(SEL_POSISI, 'test'), { querySelectorAll() { return []; } });
  assert.strictEqual(sNone.text, '', 'selector yatim harus menghasilkan teks kosong');
  assert.strictEqual(sNone.via, 'none', 'selector yatim harus via none');
  assert.strictEqual(sNone.lastRead, '', 'selector yatim: tidak ada teks terbaca untuk diagnostik');

  // 16f. waitReply: balasan yang teksnya SAMA PERSIS dengan baseline
  // tetap diterima bila posisinya fresh (jangkar probe) — lubang
  // lama: teks === baseline selalu tertolak sampai timeout.
  const isHarvest = (s) => s.includes('/*mp-harvest*/');
  {
    // Balasan ronde SEBELUMNYA teksnya persis sama dengan balasan
    // ronde ini (baseline === teks balasan baru): bacaan non-fresh
    // tertolak oleh aturan baseline, bacaan fresh wajib diterima.
    const segar = { text: TEKS_BALASAN, via: 'list', lastRead: TEKS_BALASAN, fresh: true };
    const antre = [
      { text: TEKS_BALASAN, via: 'list', lastRead: 'test', fresh: false },
      { text: TEKS_BALASAN, via: 'list', lastRead: 'test', fresh: false },
      segar, segar, segar, segar
    ];
    const wv = fakeWebview(async (w, script) => (isHarvest(script) ? (antre.length ? antre.shift() : segar) : ''));
    const hasil = await Relay.waitReply(wv, CALIB, { baseline: TEKS_BALASAN, timeout: 5000, interval: 10, sentText: 'test' });
    assert.strictEqual(hasil, TEKS_BALASAN, 'balasan fresh harus diterima walau teksnya sama persis dengan baseline');
  }
  // 16g. waitReply timeout: diagnostik memuat teks terakhir terbaca.
  {
    const wv = fakeWebview(async (w, script) => (isHarvest(script) ? { text: '', via: 'list', lastRead: 'test', fresh: false } : ''));
    const hasil = await Relay.waitReply(wv, CALIB, { baseline: '', timeout: 200, interval: 10, sentText: 'test' });
    assert.strictEqual(hasil, null, 'tanpa balasan valid, waitReply tetap null');
    assert.strictEqual(Relay.lastHarvestDiag.lastRead, 'test', 'diagnostik timeout harus memuat teks terakhir yang terbaca pemanen');
    assert.ok(Relay.lastHarvestDiag.polls >= 1, 'diagnostik harus mencatat jumlah polling');
  }
  {
    const wv = fakeWebview(async (w, script) => (isHarvest(script) ? { text: '', via: 'none', lastRead: '', fresh: false } : ''));
    const hasil = await Relay.waitReply(wv, CALIB, { baseline: '', timeout: 200, interval: 10, sentText: 'test' });
    assert.strictEqual(hasil, null, 'tanpa bacaan apa pun, waitReply tetap null');
    assert.strictEqual(Relay.lastHarvestDiag.lastRead, '', 'diagnostik harus kosong bila pemanen tidak membaca balon apa pun');
  }

  /* ---------- 17. (1.0.7) Jangkar probe: kemunculan terakhir + identitas node ---------- */
  // Bukti lapangan 1.0.6 (ronde "Test" 20:36): diagnostik membaca
  // "Masih di sini, aman." di setiap polling sampai timeout, padahal
  // balasan baru "Oke, aman." ada di ruangan Luna. Mekanisme dari
  // kode 1.0.6: matchProbe hanya menerima sibling yang teksnya
  // PERSIS sama dengan probe atau DIAWALI probe (aturan mengandung
  // mati untuk probe < 20 karakter), sementara teks baris pesan di
  // halaman bukan teks polos (ada pembungkus pengirim/waktu) ->
  // jangkar tidak pernah terbentuk -> pembaca jatuh ke teks node
  // jangkar (= balon baseline itu sendiri) selamanya -> syarat
  // waitReply (fresh || teks !== baseline) mustahil terpenuhi.
  assert.ok(relayJs.includes('baselineKey'), 'pembaca panen harus menerima kunci node baseline (1.0.7)');
  assert.ok(relayJs.includes('anchorText'), 'pembaca panen harus melaporkan teks node jangkar untuk diagnostik (1.0.7)');
  assert.ok(kirimBody.includes('Jangkar panen: probe'), 'catatan timeout wajib menyebut jangkar panen (probe + node terpilih) (1.0.7)');
  assert.ok(kirimBody.includes('baselineNodeKey: basePersona.nodeKey'), 'ronde persona wajib meneruskan kunci node baseline (1.0.7)');
  assert.ok(kirimBody.includes('baselineNodeKey: lane.baselineNodeKey'), 'ronde utama wajib meneruskan kunci node baseline jalurnya (1.0.7)');
  assert.ok(diskusiBody.includes('baselineNodeKey: baseDiskusi.nodeKey'), 'ronde diskusi wajib meneruskan kunci node baseline (1.0.7)');

  // 17a. REPRODUKSI BENTUK LAPANGAN persis: baris pemilik berteks
  // terbungkus ("Pian\ntest" / "Pian\nTest"), dua pesan kembar
  // "test"/"Test" dengan dua balasan berbeda; selector posisi
  // menunjuk paragraf di balon baseline ("Masih di sini, aman.").
  // Pembaca 1.0.7 harus: berlabuh di kemunculan TERAKHIR ("Test"),
  // dan memanen balasan KEDUA ("Oke, aman.").
  const TEKS_OLD = 'Masih di sini, aman.';
  const TEKS_NEW = 'Oke, aman.';
  const rowPemilik = (teks) => fakeEl('DIV', '', [fakeEl('SPAN', 'Pian'), fakeEl('P', teks)]);
  const rowBalas = (teks) => fakeEl('DIV', '', [fakeEl('P', teks)]);
  const rPersona = rowPemilik(TEKS_PERSONA);
  const rAsst1 = rowBalas(TEKS_ASST1);
  const rTestOld = rowPemilik('test');
  const rBase = rowBalas(TEKS_OLD);
  const rTestNew = rowPemilik('Test');
  const rOke = rowBalas(TEKS_NEW);
  const listLapangan = fakeEl('DIV', '', [rPersona, rAsst1, rTestOld, rBase, rTestNew, rOke]);
  fakeEl('BODY', '', [listLapangan]);
  const pBase = rBase.children[0];
  const SEL_LAPANGAN = 'body > div > div:nth-of-type(4) > p';
  const docLapangan = { querySelectorAll(sel) { return sel === SEL_LAPANGAN ? [pBase] : []; } };
  // Baseline (probe ''): teks + kunci node baseline.
  const baseLap = runSmart(B3.readReplySmartScript(SEL_LAPANGAN, '', ''), docLapangan);
  assert.strictEqual(baseLap.text, TEKS_OLD, 'baseline harus membaca balon baseline');
  assert.ok(baseLap.nodeKey, 'pembacaan baseline harus mengembalikan kunci identitas node');
  // Polling ronde "Test": jangkar wajib kemunculan terakhir.
  const panenLap = runSmart(B3.readReplySmartScript(SEL_LAPANGAN, 'Test', baseLap.nodeKey), docLapangan);
  assert.strictEqual(panenLap.text, TEKS_NEW, 'kasus lapangan: balasan KEDUA ("Oke, aman.") harus terpanen, bukan baseline yang terbaca berulang');
  assert.strictEqual(panenLap.fresh, true, 'kasus lapangan: balasan sesudah jangkar terakhir harus fresh');
  assert.strictEqual(panenLap.anchorText, 'Pian\nTest',
    'jangkar harus node "Test" (kemunculan terakhir), bukan node "test" yang lebih lama');
  assert.notStrictEqual(panenLap.nodeKey, baseLap.nodeKey, 'node kandidat harus berbeda identitasnya dari node baseline');

  // 17b. Kasus banyak-node: dua pesan pemilik kembar persis "test"
  // dengan balasan yang teksnya IDENTIK dengan baseline ("Siap.") —
  // node baru sesudah jangkar terakhir wajib diterima karena
  // identitas nodenya beda (lubang teks-saja: selalu tertolak).
  const bSendiri = (t) => fakeEl('DIV', t);
  const mOwn1 = bSendiri('test');
  const mRep1 = bSendiri('Siap.');
  const mOwn2 = bSendiri('test');
  const mRep2 = bSendiri('Siap.');
  const listKembar = fakeEl('DIV', '', [mOwn1, mRep1, mOwn2, mRep2]);
  fakeEl('BODY', '', [listKembar]);
  const SEL_MULTI = '[data-testid="balon"]';
  const docKembar = { querySelectorAll(sel) { return sel === SEL_MULTI ? [mOwn1, mRep1, mOwn2, mRep2] : []; } };
  const baseKembar = runSmart(B3.readReplySmartScript(SEL_MULTI, '', ''), docKembar);
  assert.strictEqual(baseKembar.text, 'Siap.', 'baseline kasus kembar = balasan terakhir sebelum kirim');
  // Baseline yang benar untuk ronde kedua adalah node mRep1; simulasikan
  // kunci baseline dari keadaan sebelum mOwn2/mRep2 ada:
  const docKembarAwal = { querySelectorAll(sel) { return sel === SEL_MULTI ? [mOwn1, mRep1] : []; } };
  const baseKembarAwal = runSmart(B3.readReplySmartScript(SEL_MULTI, '', ''), docKembarAwal);
  const panenKembar = runSmart(B3.readReplySmartScript(SEL_MULTI, 'test', baseKembarAwal.nodeKey), docKembar);
  assert.strictEqual(panenKembar.text, 'Siap.', 'balasan baru yang teksnya identik dengan baseline tetap harus terpanen');
  assert.strictEqual(panenKembar.fresh, true, 'identitas node baru (bukan teks) yang membuktikan kesegaran');
  assert.strictEqual(panenKembar.nodeKey, baseKembar.nodeKey, 'kandidat harus node balasan TERAKHIR (sesudah jangkar terakhir)');
  assert.notStrictEqual(panenKembar.nodeKey, baseKembarAwal.nodeKey, 'kandidat tidak boleh node baseline itu sendiri');

  // 17c. waitReply ujung-ke-ujung dengan skrip beneran di vm:
  // balasan identik-teks dari node baru diterima (bukan timeout).
  {
    let docNow = docKembarAwal;
    const wv = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-harvest*/')) {
        const ctx = { document: docNow, window: {}, console };
        vm.createContext(ctx);
        return vm.runInContext(script, ctx);
      }
      return '';
    });
    const base = await Relay.readBaseline(wv, { input: '#i', send: '#s', reply: SEL_MULTI });
    assert.strictEqual(base.text, 'Siap.', 'readBaseline harus mengembalikan teks baseline');
    assert.ok(base.nodeKey, 'readBaseline harus mengembalikan kunci node baseline');
    docNow = docKembar; // pesan "test" kedua + balasan "Siap." kedua tiba
    const hasil = await Relay.waitReply(wv, { input: '#i', send: '#s', reply: SEL_MULTI },
      { baseline: base.text, baselineNodeKey: base.nodeKey, timeout: 5000, interval: 10, sentText: 'test' });
    assert.strictEqual(hasil, 'Siap.', 'waitReply harus menerima balasan node-baru walau teksnya sama persis dengan baseline');
  }

  // 17d. Jangkar cadangan identitas (kasus banyak-node, selector
  // hanya cocok balon balasan): probe tidak pernah ada di daftar,
  // tapi node sesudah node baseline yang bukan-probe = balasan baru.
  {
    const rep0 = bSendiri('Siap, halo! Aku Luna Maya, bagian Riset & angka.');
    const repB = bSendiri(TEKS_OLD);
    const listRep = fakeEl('DIV', '', [rep0, repB]);
    fakeEl('BODY', '', [listRep]);
    const SEL_REP = '[data-testid="balon-balasan"]';
    const docRepAwal = { querySelectorAll(sel) { return sel === SEL_REP ? [rep0, repB] : []; } };
    const baseRep = runSmart(B3.readReplySmartScript(SEL_REP, '', ''), docRepAwal);
    assert.strictEqual(baseRep.text, TEKS_OLD);
    const repN = bSendiri(TEKS_NEW);
    repN.parentElement = listRep; listRep.children.push(repN);
    const docRepBaru = { querySelectorAll(sel) { return sel === SEL_REP ? [rep0, repB, repN] : []; } };
    const panenRep = runSmart(B3.readReplySmartScript(SEL_REP, 'Test', baseRep.nodeKey), docRepBaru);
    assert.strictEqual(panenRep.text, TEKS_NEW, 'jangkar cadangan identitas harus memanen balasan baru sesudah node baseline');
    assert.strictEqual(panenRep.fresh, true, 'jangkar cadangan identitas: kandidat sesudah baseline = fresh');
  }

  // 17e. Jangkar cadangan identitas (kasus posisi, baris beda tag):
  // baris pemilik SECTION, baris balasan DIV — probe tidak pernah
  // satu daftar sibling dengan jangkar; fallback memakai sibling
  // yang memuat node baseline di tingkat daftar pesan.
  {
    const ownSec = (t) => fakeEl('SECTION', '', [fakeEl('P', t)]);
    const repDiv = (t) => fakeEl('DIV', '', [fakeEl('P', t)]);
    const sP = ownSec(TEKS_PERSONA);
    const dA1 = repDiv(TEKS_ASST1);
    const sOld = ownSec('test');
    const dBase = repDiv(TEKS_OLD);
    const sNew = ownSec('Test');
    const dOke = repDiv(TEKS_NEW);
    const listCampur = fakeEl('DIV', '', [sP, dA1, sOld, dBase, sNew, dOke]);
    fakeEl('BODY', '', [listCampur]);
    const pBaseC = dBase.children[0];
    const SEL_CAMPUR = 'body > div > div:nth-of-type(2) > p';
    const docCampur = { querySelectorAll(sel) { return sel === SEL_CAMPUR ? [pBaseC] : []; } };
    const baseC = runSmart(B3.readReplySmartScript(SEL_CAMPUR, '', ''), docCampur);
    assert.strictEqual(baseC.text, TEKS_OLD, 'baseline kasus beda-tag harus terbaca');
    const panenC = runSmart(B3.readReplySmartScript(SEL_CAMPUR, 'Test', baseC.nodeKey), docCampur);
    assert.strictEqual(panenC.text, TEKS_NEW, 'fallback identitas beda-tag harus memanen balasan sesudah node baseline');
    assert.strictEqual(panenC.fresh, true, 'fallback identitas beda-tag: fresh');
    assert.strictEqual(panenC.anchorText, TEKS_OLD, 'fallback identitas: anchorText = teks node baseline (jangkar yang dipakai)');
  }

  // 17f. Diagnostik waitReply per jalur: probe + anchorText terisi
  // walau timeout (pesan terkirim, balasan tidak pernah datang).
  {
    const rP2 = rowPemilik(TEKS_PERSONA);
    const rA2 = rowBalas(TEKS_ASST1);
    const rTO = rowPemilik('test');
    const rB2 = rowBalas(TEKS_OLD);
    const rTN = rowPemilik('Test');
    const listMacet = fakeEl('DIV', '', [rP2, rA2, rTO, rB2, rTN]); // tanpa balasan baru
    fakeEl('BODY', '', [listMacet]);
    const pB2 = rB2.children[0];
    const SEL_MACET = 'body > div > div:nth-of-type(4) > p';
    const docMacet = { querySelectorAll(sel) { return sel === SEL_MACET ? [pB2] : []; } };
    const wv = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-harvest*/')) {
        const ctx = { document: docMacet, window: {}, console };
        vm.createContext(ctx);
        return vm.runInContext(script, ctx);
      }
      return '';
    });
    const calibM = { input: '#i', send: '#s', reply: SEL_MACET };
    const baseM = await Relay.readBaseline(wv, calibM);
    const diagM = {};
    const hasilM = await Relay.waitReply(wv, calibM,
      { baseline: baseM.text, baselineNodeKey: baseM.nodeKey, timeout: 200, interval: 10, sentText: 'Test', diag: diagM });
    assert.strictEqual(hasilM, null, 'tanpa balasan baru, waitReply tetap null');
    assert.strictEqual(diagM.probe, 'Test', 'diag per jalur harus memuat probe yang dipakai');
    assert.ok(diagM.anchorText && diagM.anchorText.includes('Test'), 'diag per jalur harus memuat teks node jangkar (probe berlabuh di pesan "Test")');
    assert.ok(diagM.polls >= 1, 'diag per jalur harus mencatat polling');
  }

  /* ---------- 18. (1.0.7) Ronde PARALEL: antar bersamaan, panen bersamaan ---------- */
  assert.ok(kirimBody.includes('RONDE PARALEL (1.0.7)'), 'kirimGrup harus menandai orkestrasi paralel 1.0.7');
  assert.ok(kirimBody.includes('const lanes = await Promise.all(members.map(async (m) => {'), 'fase antar harus Promise.all per jalur anggota');
  assert.ok(kirimBody.includes('await Promise.all(lanes.filter((l) => l.ok).map(async (lane) => {'), 'fase panen harus Promise.all per jalur yang antarnya berhasil');
  assert.ok(kirimBody.indexOf('FASE ANTAR') < kirimBody.indexOf('FASE PANEN'), 'fase antar wajib mendahului fase panen');
  assert.ok(kirimBody.indexOf('FASE PANEN') < kirimBody.indexOf('await jalankanRondeDiskusi('), 'ronde diskusi tetap SESUDAH ronde utama selesai');
  assert.ok(kirimBody.includes('diag: lane.diag'), 'tiap jalur panen paralel wajib diagnya sendiri');

  // Perilaku headless: dua anggota diorkestrasi persis pola app.js
  // (jalur antar Promise.all -> fase panen Promise.all). Anggota A
  // balasannya lambat (muncul di polling ke-12), anggota B cepat
  // (polling ke-3). Yang dibuktikan: (1) KEDUA antar selesai sebelum
  // panen pertama selesai — antar tidak menunggu panen siapa pun;
  // (2) balasan B masuk duluan walau A diantar duluan.
  {
    const buatWvAnggota = (nama, pollsSampaiBalas, teksBalasan) => {
      let harvestCalls = 0;
      return fakeWebview(async (w, script) => {
        if (isProbe(script)) return true;
        if (isEnter(script)) return { ok: true };
        if (isVerify(script)) return true;
        if (isFill(script)) return { ok: true, value: 'test' };
        if (isClick(script)) return { ok: true };
        if (script.includes('/*mp-harvest*/')) {
          harvestCalls += 1;
          if (harvestCalls <= 1) return { text: '', via: 'multi', lastRead: '', fresh: false, nodeKey: '', anchorText: '' }; // bacaan baseline
          const n = harvestCalls - 1;
          if (n >= pollsSampaiBalas) return { text: teksBalasan, via: 'multi', lastRead: teksBalasan, fresh: true, nodeKey: 'k-' + nama, anchorText: 'test' };
          return { text: '', via: 'multi', lastRead: 'test', fresh: false, nodeKey: '', anchorText: 'test' };
        }
        return '';
      });
    };
    const events = [];
    const wvA = buatWvAnggota('A', 12, 'Balasan A, pelan tapi pasti.');
    const wvB = buatWvAnggota('B', 3, 'Balasan B, cepat sekali.');
    const mkLane = async (nama, wv) => {
      const base = await Relay.readBaseline(wv, CALIB);
      await Relay.sendWithRetry(wv, CALIB, 'test');
      events.push('antar-' + nama);
      return { nama, wv, baseline: base.text, baselineNodeKey: base.nodeKey };
    };
    const lanesPar = await Promise.all([mkLane('A', wvA), mkLane('B', wvB)]);
    await Promise.all(lanesPar.map(async (lane) => {
      const r = await Relay.waitReply(lane.wv, CALIB, { baseline: lane.baseline, baselineNodeKey: lane.baselineNodeKey, timeout: 8000, interval: 10, sentText: 'test' });
      events.push('panen-' + lane.nama + ':' + (r ? 'ok' : 'null'));
    }));
    const iAntarA = events.indexOf('antar-A');
    const iAntarB = events.indexOf('antar-B');
    const iPanenA = events.findIndex((e) => e.indexOf('panen-A') === 0);
    const iPanenB = events.findIndex((e) => e.indexOf('panen-B') === 0);
    assert.ok(iAntarA >= 0 && iAntarB >= 0 && iPanenA >= 0 && iPanenB >= 0, 'semua tahap paralel harus terjadi: ' + events.join(', '));
    assert.ok(iAntarA < iPanenB && iAntarB < iPanenB, 'KEDUA antar harus selesai sebelum panen pertama (B) selesai — antar tidak menunggu panen');
    assert.ok(iPanenB < iPanenA, 'balasan anggota kedua (B, cepat) harus masuk duluan walau A diantar duluan');
    assert.ok(events[iPanenA].endsWith(':ok') && events[iPanenB].endsWith(':ok'), 'kedua balasan harus terpanen pada ronde paralel');
  }

  /* ---------- 19. (1.0.8) Beda-himpunan + pengamat hidup + kamera diagnostik + uji diri ---------- */
  // Bukti lapangan 1.0.7 (ronde "@Luna Maya halo luna" 21:04, user
  // terkonfirmasi jalan 1.0.7): catatan penutup membaca "Oke, aman."
  // (balasan ronde SEBELUMNYA = teks node baseline) dan footer
  // "Selesai: 0 dari 1", padahal balasan baru "Halo! Ada apa?" ADA
  // di halaman Luna. Pembaca jangkar terpaku di node baseline pada
  // DOM asli walau uji DOM palsunya lolos. 1.0.8 mengganti panen
  // utama menjadi beda-himpunan teks baris (multiset), menambah
  // pengamat MutationObserver sebagai pemicu cek, kamera diagnostik
  // berkas pada timeout, label versi tercetak, dan uji diri akun.
  for (const fn of ['snapshotRows', 'installObserver', 'evaluateRows', 'noteSignal', 'signalCount']) {
    assert.strictEqual(typeof Relay[fn], 'function', 'Relay.' + fn + ' harus ada (1.0.8)');
  }
  assert.strictEqual(typeof Relay.plausibleReason, 'function', 'Relay.plausibleReason harus ada (1.0.8)');
  assert.ok(relayJs.includes('function collectRowsScript('), 'relay.js harus punya collectRowsScript (1.0.8)');
  assert.ok(relayJs.includes('/*mp-rows*/'), 'skrip kumpul baris harus punya penanda /*mp-rows*/');
  assert.ok(relayJs.includes('function installObserverScript('), 'relay.js harus punya installObserverScript (1.0.8)');
  assert.ok(relayJs.includes('/*mp-observer*/'), 'skrip pengamat harus punya penanda /*mp-observer*/');
  assert.ok(relayJs.includes('MP-SINYAL-PANEN'), 'pengamat harus meneriakkan sinyal MP-SINYAL-PANEN lewat console');
  assert.ok(relayJs.includes("'beda-himpunan'"), 'waitReply harus menandai jalur beda-himpunan di diagnostik');
  assert.ok(appJs.includes('beforeRows: lane.beforeRows'), 'ronde utama wajib meneruskan beforeRows ke waitReply (1.0.8)');
  assert.ok(appJs.includes('await Relay.snapshotRows(wv, calib)'), 'ronde utama wajib snapshot baris sebelum kirim (1.0.8)');
  assert.ok(appJs.includes('async function tulisDiagPanen('), 'app.js harus punya penulis berkas diagnostik (kamera 1.0.8)');
  assert.ok(appJs.includes('panen-gagal-'), 'nama berkas diagnostik harus berpola panen-gagal-<anggota>-<timestamp>.txt');
  assert.ok(appJs.includes('Rincian struktur halaman tersimpan di berkas '), 'catatan timeout wajib merujuk berkas diagnostik');
  assert.ok(appJs.includes('di folder data aplikasi.'), 'catatan timeout wajib menyebut berkasnya di folder data aplikasi');
  assert.ok(appJs.includes('Jangkar panen: tidak terbentuk.'), 'catatan timeout wajib memuat baris jangkar walau jangkar tidak terbentuk (lubang diagnostik 1.0.7)');
  assert.ok(appJs.includes('async function cekDiriAnggota('), 'app.js harus punya uji diri keterbacaan akun (1.0.8)');
  assert.ok(appJs.includes('akun-dot'), 'sidebar harus merender titik status uji diri');
  assert.ok(appJs.includes('MP-SINYAL-PANEN'), 'app.js harus mendengar sinyal pengamat dari console webview');
  assert.ok(appJs.includes('Relay.noteSignal(wv)'), 'sinyal console webview harus diteruskan ke Relay.noteSignal');
  const preloadJs = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  assert.ok(preloadJs.includes('diag:write'), 'preload harus menjembatani diag:write (1.0.8)');
  assert.ok(mainJs.includes('diag:write'), 'main.js harus menangani diag:write (1.0.8)');
  assert.ok(mainJs.includes('writeDiag'), 'main.js harus menulis diagnostik lewat Store.writeDiag');
  const cssSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');
  assert.ok(cssSrc.includes('.akun-dot'), 'styles.css harus punya kelas titik status akun');
  assert.ok(htmlSrc.includes('v1.0.34'), 'footer sidebar harus mencetak versi v1.0.24');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version, '1.0.34', 'package.json harus versi 1.0.34');

  // 19a. evaluateRows: multiset, pengecualian pesan terkirim,
  // aturan posisi, dan alasan penolakan untuk kamera diagnostik.
  {
    const ev = Relay.evaluateRows(['Halo semua', 'Siap.'], ['Halo semua', 'Siap.', 'Pian halo luna', 'Halo! Ada apa?'], 'halo luna');
    assert.strictEqual(ev.candidate, 'Halo! Ada apa?', 'baris baru sesudah pesan terkirim harus jadi kandidat');
    assert.strictEqual(ev.details[2].status, 'pesan terkirim sendiri', 'baris pesan pemilik tidak boleh jadi kandidat');
    const ev2 = Relay.evaluateRows(['Siap.'], ['Siap.', 'Siap.'], 'tanya');
    assert.strictEqual(ev2.candidate, 'Siap.', 'baris ekstra yang teksnya kembar dengan beforeSet tetap kandidat (multiset, bukan himpunan polos)');
    assert.strictEqual(ev2.details[0].status, 'sudah ada sebelum kirim');
    const ev3 = Relay.evaluateRows([], ['Balasan nyasar.', 'Pian tanya'], 'tanya');
    assert.strictEqual(ev3.candidate, null, 'baris baru SEBELUM posisi pesan terkirim tidak boleh dipanen');
    assert.ok(/sebelum pesan terkirim/.test(ev3.details[0].status), 'status pengabaian posisi harus tercatat');
    const ev4 = Relay.evaluateRows([], ['Pian tanya', '0:00'], 'tanya');
    assert.strictEqual(ev4.candidate, null, '"0:00" tetap tertolak di jalur beda-himpunan');
    assert.ok(/ditolak validasi: pola waktu\/durasi/.test(ev4.details[1].status), 'alasan tolak validasi harus tercatat untuk kamera diagnostik');
    // Balasan yang MENGUTIP teks terkirim tidak boleh tertelan
    // sebagai "pesan terkirim sendiri" (temuan review 1.0.8:
    // sentIdx wajib kecocokan baru pertama, bukan terakhir).
    const ev5 = Relay.evaluateRows([], ['Pian halo luna', 'halo luna, ada apa?'], 'halo luna');
    assert.strictEqual(ev5.candidate, 'halo luna, ada apa?', 'balasan yang mengutip teks terkirim tetap harus jadi kandidat');
    assert.strictEqual(ev5.details[0].status, 'pesan terkirim sendiri', 'baris kiriman tetap yang ditandai terkirim, bukan balasannya');
  }

  // 19b lama (kasus wadah-asing bukti 1.0.7: jangkar terpaku di
  // baseline, beda-himpunan memanen balasan beda-jenis-elemen)
  // DIGANTI oleh regresi bagian 20 di bawah: kolektor 1.0.9
  // mengumpulkan baris bertanda tangan struktural yang sama,
  // jadi struktur pembunuh yang relevan kini adalah jebakan
  // satu-node bukti lapangan 1.0.8 — direproduksi persis di sana.
  const sb8 = { window: {}, setTimeout, clearTimeout, console };
  vm.createContext(sb8);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8') +
    '\n;window.__b = { readReplySmartScript, collectRowsScript, installObserverScript };',
    sb8
  );
  const B8 = sb8.window.__b;
  const runGuest8 = (script, doc) => {
    const ctx = { document: doc, window: {}, console };
    vm.createContext(ctx);
    return vm.runInContext(script, ctx);
  };

  // 19c. Kandidat streaming: teks berubah dua kali lalu stabil —
  // yang dipanen teks final, bukan potongan yang masih ditulis.
  {
    const CAND_FINAL = 'Balasan lengkapnya sudah jadi, ini dia.';
    const antreBaris = [
      ['Riwayat lama.', 'Pian @Luna Maya halo luna', 'Lagi nulis bagian perta'],
      ['Riwayat lama.', 'Pian @Luna Maya halo luna', 'Lagi nulis bagian pertama dan kedua'],
      ['Riwayat lama.', 'Pian @Luna Maya halo luna', CAND_FINAL],
      ['Riwayat lama.', 'Pian @Luna Maya halo luna', CAND_FINAL],
      ['Riwayat lama.', 'Pian @Luna Maya halo luna', CAND_FINAL]
    ];
    const wv = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-observer*/')) return { ok: true, watched: 'wadah daftar pesan' };
      if (script.includes('/*mp-rows*/')) return antreBaris.length ? antreBaris.shift() : ['Riwayat lama.', 'Pian @Luna Maya halo luna', CAND_FINAL];
      if (script.includes('/*mp-harvest*/')) return { text: 'Riwayat lama.', via: 'single', lastRead: 'Riwayat lama.', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const diagS = {};
    const hasil = await Relay.waitReply(wv, { input: '#i', send: '#s', reply: '.balon' }, { baseline: 'Riwayat lama.', timeout: 5000, interval: 10, sentText: '@Luna Maya halo luna', beforeRows: ['Riwayat lama.'], diag: diagS });
    assert.strictEqual(hasil, CAND_FINAL, 'kandidat streaming harus dipanen hanya sesudah teksnya stabil 2 polling berturut-turut');
    assert.ok(diagS.polls >= 4, 'panen streaming butuh beberapa polling (teks berubah mereset kestabilan)');
  }

  // 19d. Pengamat hidup: skrip guest meneriakkan sinyal saat node
  // baru disisipkan; di sisi host, sinyal membangunkan waitReply
  // jauh sebelum siklus polling lambat (interval 60 detik).
  {
    const logs = [];
    const anakWadah = [fakeEl('DIV', 'Baris lama.'), fakeEl('DIV', 'Baris lama dua.')];
    const wadah = fakeEl('DIV', '', anakWadah);
    fakeEl('BODY', '', [wadah]);
    let moCallback = null;
    class FakeMO { constructor(cb) { moCallback = cb; } observe() {} disconnect() {} }
    const docObs = { querySelectorAll(sel) { return sel === '.balon' ? [anakWadah[0]] : []; } };
    const ctxObs = { document: docObs, window: {}, console: { log: (s) => logs.push(String(s)) }, MutationObserver: FakeMO, setTimeout, clearTimeout };
    vm.createContext(ctxObs);
    const pasang = vm.runInContext(B8.installObserverScript('.balon'), ctxObs);
    assert.strictEqual(pasang.ok, true, 'pengamat harus terpasang di DOM palsu');
    const barisBaru = fakeEl('DIV', 'Balasan yang baru dirender.');
    barisBaru.parentElement = wadah; wadah.children.push(barisBaru);
    moCallback([{ type: 'childList' }]);
    await new Promise((r) => setTimeout(r, 250)); // debounce guest 120 ms
    assert.ok(logs.some((l) => l.indexOf('MP-SINYAL-PANEN') === 0), 'node baru harus memicu teriakan MP-SINYAL-PANEN dari pengamat');

    let barisKini = ['Riwayat lama.', 'Pian @Luna Maya halo luna'];
    const wv = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-observer*/')) return { ok: true, watched: 'wadah daftar pesan' };
      if (script.includes('/*mp-rows*/')) return barisKini.slice();
      if (script.includes('/*mp-harvest*/')) return { text: 'Riwayat lama.', via: 'single', lastRead: 'Riwayat lama.', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const diagO = {};
    const mulai = Date.now();
    const janji = Relay.waitReply(wv, { input: '#i', send: '#s', reply: '.balon' }, { baseline: 'Riwayat lama.', timeout: 8000, interval: 60000, sentText: '@Luna Maya halo luna', beforeRows: ['Riwayat lama.'], diag: diagO });
    setTimeout(() => { barisKini = ['Riwayat lama.', 'Pian @Luna Maya halo luna', 'Balasan kilat dari pengamat.']; Relay.noteSignal(wv); }, 300);
    setTimeout(() => { Relay.noteSignal(wv); }, 600);
    const hasilO = await janji;
    assert.strictEqual(hasilO, 'Balasan kilat dari pengamat.', 'sinyal pengamat harus memicu panen tanpa menunggu polling lambat');
    assert.ok(Date.now() - mulai < 4000, 'panen berbekal sinyal harus selesai dalam hitungan detik, bukan siklus polling 60 detik');
    assert.ok(diagO.observer.indexOf('terpasang') === 0, 'diag harus mencatat pengamat terpasang');
    assert.ok(diagO.signals >= 1, 'diag harus mencatat sinyal pengamat yang diterima');
  }

  // 19e. Pengamat GAGAL pasang -> polling lambat tetap memanen,
  // dan kegagalannya tercatat di diagnostik.
  {
    const wv = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-observer*/')) return { ok: false, error: 'MutationObserver tidak tersedia di halaman ini.' };
      if (script.includes('/*mp-rows*/')) return ['Riwayat lama.', 'Pian @Luna Maya halo luna', 'Balasan lewat polling cadangan.'];
      if (script.includes('/*mp-harvest*/')) return { text: 'Riwayat lama.', via: 'single', lastRead: 'Riwayat lama.', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const diagG = {};
    const hasil = await Relay.waitReply(wv, { input: '#i', send: '#s', reply: '.balon' }, { baseline: 'Riwayat lama.', timeout: 5000, interval: 150, sentText: '@Luna Maya halo luna', beforeRows: ['Riwayat lama.'], diag: diagG });
    assert.strictEqual(hasil, 'Balasan lewat polling cadangan.', 'pengamat gagal pasang -> polling lambat tetap harus memanen');
    assert.ok(diagG.observer.indexOf('gagal') === 0, 'kegagalan pasang pengamat harus tercatat di diagnostik');
  }

  // 19f. Timeout: diagnostik memuat semua bahan kamera diagnostik
  // (beforeSet count, rincian baris terakhir + statusnya, pengamat).
  {
    const wv = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-observer*/')) return { ok: true, watched: 'wadah daftar pesan' };
      if (script.includes('/*mp-rows*/')) return ['Riwayat lama.', 'Pian @Luna Maya halo luna'];
      if (script.includes('/*mp-harvest*/')) return { text: 'Riwayat lama.', via: 'single', lastRead: 'Riwayat lama.', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const diagT = {};
    const hasil = await Relay.waitReply(wv, { input: '#i', send: '#s', reply: '.balon' }, { baseline: 'Riwayat lama.', timeout: 300, interval: 10, sentText: '@Luna Maya halo luna', beforeRows: ['Riwayat lama.'], diag: diagT });
    assert.strictEqual(hasil, null, 'tanpa balasan baru, waitReply tetap null');
    assert.strictEqual(diagT.beforeCount, 1, 'diag timeout harus mencatat jumlah baris beforeSet');
    assert.ok(Array.isArray(diagT.rowsDetail) && diagT.rowsDetail.length === 2, 'diag timeout harus memuat rincian baris polling terakhir untuk berkas diagnostik');
    assert.strictEqual(diagT.rowsDetail[0].status, 'sudah ada sebelum kirim');
    assert.strictEqual(diagT.rowsDetail[1].status, 'pesan terkirim sendiri');
    assert.ok(diagT.observer.length > 0, 'diag timeout harus memuat status pengamat');
  }

  /* ---------- 20. (1.0.9) Kolektor global bertanda tangan: reproduksi jebakan satu-node ---------- */
  // Bukti lapangan 1.0.8 (berkas diagnostik asli Mac pemilik:
  // panen-gagal-luna-maya-2026-12-03T14-27-11.txt, ronde Grup
  // Produksi 21:27, pesan "@Luna Maya hei"): beforeSet = 1 baris
  // ("Halo! Ada apa?"), baris polling terakhir = baris yang sama,
  // pengamat terpasang di "wadah daftar pesan" dengan sinyal 0,
  // jangkar tidak terbentuk — padahal halaman asli berisi 8+ baris.
  // Kolektor 1.0.8 (pendakian wadah dari node kalibrasi) hanya
  // pernah melihat node kalibrasi itu sendiri. 1.0.9: node
  // kalibrasi hanya petunjuk TANDA TANGAN struktural; baris
  // dikumpulkan global dari seluruh dokumen di area percakapan.
  assert.ok(relayJs.includes('function mpDiscover('), 'relay.js harus punya penemuan struktur global mpDiscover (1.0.9)');
  assert.ok(relayJs.includes('const DISCOVERY_SNIPPET'), 'penemuan global harus satu cuplikan bersama kolektor + pengamat (1.0.9)');
  assert.ok(relayJs.includes('collectRowsScript(calib.reply, calib.input)'), 'snapshotRows harus meneruskan selector kolom ketik ke kolektor (petunjuk area, 1.0.9)');
  assert.ok(relayJs.includes('installObserverScript(calib.reply, calib.input)'), 'installObserver harus meneruskan selector kolom ketik ke pengamat (1.0.9; bentuk 1.0.16 dikembalikan di 1.0.18 — argumen paksa pasang-ulang 1.0.17 dibuang bersama Tahap A)');
  assert.ok(appJs.includes('Kolektor global (snapshot sebelum kirim): '), 'berkas diagnostik wajib memuat ringkasan kolektor sebelum kirim (1.0.9)');
  assert.ok(appJs.includes('Kolektor global (polling terakhir): '), 'berkas diagnostik wajib memuat ringkasan kolektor polling terakhir (1.0.9)');
  assert.ok(appJs.includes('beforeMeta: lane.beforeMeta'), 'ronde utama wajib meneruskan meta kolektor ke penulis diagnostik (1.0.9)');
  assert.ok(appJs.includes("hasil = 'satu'"), 'uji diri 1 baris tetap mencatat status khusus satu-baris (1.0.9; teks judul titik "kolektor hanya melihat satu balon" pensiun di 1.0.28 — titik kini dari keadaan hidup webview, lihat titik.test.js)');
  assert.ok(appJs.includes("'satu'"), 'uji diri harus punya status khusus satu-baris (1.0.9)');
  assert.ok(appJs.includes('snap.rows.length >= 2'), 'uji diri: hijau hanya bila kolektor menemukan >= 2 baris (1.0.9)');
  assert.ok(cssSrc.includes('.akun-dot.warn'), 'styles.css harus punya kelas titik peringatan uji diri');

  // 20a. Struktur jebakan persis: node kalibrasi (balon balasan
  // "Halo! Ada apa?") terkurung sendirian di cabang lain halaman;
  // daftar pesan asli ada di kolom chat dengan baris-baris
  // bertanda tangan sama ('balon balasan') dan beda ('balon
  // pemilik'). Kolektor global wajib mengembalikan SEMUA baris
  // balasan sehalaman, dan panen balasan baru wajib berhasil.
  const buatBalon = (cls, teks) => { const el = fakeEl('DIV', '', [fakeEl('P', teks)]); el.className = cls; return el; };
  const trapNode = buatBalon('balon balasan', 'Halo! Ada apa?');
  const trapWrap = fakeEl('DIV', '', [trapNode]); trapWrap.className = 'jebakan';
  const cabang = fakeEl('DIV', '', [trapWrap]); cabang.className = 'cabang-lain';
  const jPersona = buatBalon('balon pemilik', 'Halo! Perkenalan dulu: nama kamu Luna Maya.');
  const jAsst1 = buatBalon('balon balasan', 'Siap, sudah dicatat! Aku Luna Maya.');
  const jTest = buatBalon('balon pemilik', 'test');
  const jMasih = buatBalon('balon balasan', 'Masih di sini, aman.');
  const jTest2 = buatBalon('balon pemilik', 'Test');
  const jOke = buatBalon('balon balasan', 'Oke, aman.');
  const jHalo = buatBalon('balon pemilik', '@Luna Maya halo luna');
  const jApa = buatBalon('balon balasan', 'Halo! Ada apa?');
  const daftarPesan = fakeEl('DIV', '', [jPersona, jAsst1, jTest, jMasih, jTest2, jOke, jHalo, jApa]);
  daftarPesan.className = 'daftar-pesan';
  const inputEl20 = fakeEl('TEXTAREA', '');
  const composer20 = fakeEl('DIV', '', [inputEl20]); composer20.className = 'composer';
  const kolomChat = fakeEl('DIV', '', [daftarPesan, composer20]); kolomChat.className = 'kolom-chat';
  fakeEl('BODY', '', [cabang, kolomChat]);
  const SEL_TRAP = 'body > div > div > div';
  const docTrap = {
    querySelectorAll(sel) { return sel === SEL_TRAP ? [trapNode] : []; },
    querySelector(sel) { return sel === '#kolom-ketik' ? inputEl20 : null; }
  };
  const calibT = { input: '#kolom-ketik', send: '#s', reply: SEL_TRAP };
  const wvT = fakeWebview(async (w, script) => {
    if (script.includes('/*mp-observer*/') || script.includes('/*mp-rows*/') || script.includes('/*mp-harvest*/')) return runGuest8(script, docTrap);
    return '';
  });
  const baseT = await Relay.readBaseline(wvT, calibT);
  assert.strictEqual(baseT.text, 'Halo! Ada apa?', 'baseline tetap terbaca dari node kalibrasi yang terkurung');
  const snapT = await Relay.snapshotRows(wvT, calibT);
  assert.ok(Array.isArray(snapT.rows), 'snapshot kolektor global harus berhasil pada struktur jebakan');
  assert.deepStrictEqual(Array.from(snapT.rows),
    ['Halo! Ada apa?', 'Siap, sudah dicatat! Aku Luna Maya.', 'Masih di sini, aman.', 'Oke, aman.', 'Halo! Ada apa?'],
    'kolektor global harus mengumpulkan SEMUA baris bertanda tangan sama sehalaman menurut urutan dokumen (node jebakan ikut sebagai duplikat teks), bukan 1 baris node kalibrasi seperti 1.0.8');
  assert.ok(snapT.meta, 'snapshot harus membawa meta kolektor untuk diagnostik');
  assert.strictEqual(snapT.meta.sigTotal, 5, 'meta: 5 elemen cocok tanda tangan di seluruh dokumen');
  assert.strictEqual(snapT.meta.sigArea, 5, 'meta: 5 elemen cocok di area percakapan');
  assert.strictEqual(snapT.meta.rowsCount, 5, 'meta: 5 baris terkumpul');
  assert.ok(/daftar-pesan/.test(snapT.meta.listDesc), 'meta: wadah daftar terpilih harus daftar pesan asli, bukan wadah jebakan');

  // Pesan baru diantar; balasan baru tiba di daftar asli.
  const rHei = buatBalon('balon pemilik', '@Luna Maya hei');
  rHei.parentElement = daftarPesan; daftarPesan.children.push(rHei);
  const rBalasBaru = buatBalon('balon balasan', 'Hei juga! Kabar baik.');
  rBalasBaru.parentElement = daftarPesan; daftarPesan.children.push(rBalasBaru);
  // Jangkar cadangan pada struktur ini tetap terpaku di teks node
  // kalibrasi (persis gejala berkas diagnostik lapangan).
  const jangkarT = runGuest8(B8.readReplySmartScript(SEL_TRAP, '@Luna Maya hei', baseT.nodeKey), docTrap);
  assert.strictEqual(jangkarT.text, 'Halo! Ada apa?', 'REPRODUKSI BUKTI 1.0.8: jangkar tetap membaca teks node kalibrasi pada struktur jebakan');
  assert.strictEqual(jangkarT.fresh, false, 'jangkar tidak boleh mengklaim fresh pada struktur jebakan');
  const diagT2 = {};
  const hasilT = await Relay.waitReply(wvT, calibT, { baseline: baseT.text, baselineNodeKey: baseT.nodeKey, timeout: 5000, interval: 10, sentText: '@Luna Maya hei', beforeRows: snapT.rows, diag: diagT2 });
  assert.strictEqual(hasilT, 'Hei juga! Kabar baik.', 'kolektor global + beda-himpunan harus memanen balasan baru pada struktur jebakan satu-node');
  assert.strictEqual(diagT2.via, 'beda-himpunan', 'panen struktur jebakan harus lewat jalur beda-himpunan');
  assert.ok(/elemen cocok di seluruh dokumen/.test(diagT2.collector || ''), 'diag waitReply harus memuat ringkasan kolektor global dari snapshot terakhir');

  // 20b. Pengamat dipasang pada wadah daftar hasil penemuan
  // global (daftar-pesan asli), bukan wadah jebakan.
  {
    let moCb2 = null;
    class FakeMO2 { constructor(cb) { moCb2 = cb; } observe() {} disconnect() {} }
    const ctxTrap = { document: docTrap, window: {}, console, MutationObserver: FakeMO2, setTimeout, clearTimeout };
    vm.createContext(ctxTrap);
    const pasangT = vm.runInContext(B8.installObserverScript(SEL_TRAP, '#kolom-ketik'), ctxTrap);
    assert.strictEqual(pasangT.ok, true, 'pengamat harus terpasang pada struktur jebakan');
    assert.ok(/daftar-pesan/.test(pasangT.watched), 'pengamat harus mengawasi wadah daftar global (daftar-pesan), bukan wadah jebakan: ' + pasangT.watched);
    assert.strictEqual(typeof moCb2, 'function', 'MutationObserver pengamat harus benar-benar dibuat');
  }

  // 20c. Snapshot tepat 1 baris (halaman hanya berisi node
  // kalibrasi — tidak ada daftar lain): kolektor jujur
  // mengembalikan 1 baris, dan aturan uji diri di app.js (sumber
  // diperiksa di atas) menjadikannya status 'satu', BUKAN hijau.
  {
    const soloNode = buatBalon('balon balasan', 'Satu-satunya balasan di halaman.');
    const soloWrap = fakeEl('DIV', '', [soloNode]); soloWrap.className = 'jebakan';
    fakeEl('BODY', '', [soloWrap]);
    const docSolo = { querySelectorAll(sel) { return sel === SEL_TRAP ? [soloNode] : []; } };
    const wvSolo = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return runGuest8(script, docSolo);
      return '';
    });
    const snapSolo = await Relay.snapshotRows(wvSolo, { input: '#kolom-ketik', send: '#s', reply: SEL_TRAP });
    assert.ok(Array.isArray(snapSolo.rows) && snapSolo.rows.length === 1, 'halaman satu balon harus menghasilkan snapshot tepat 1 baris (bahan status uji diri "satu", bukan hijau)');
    assert.strictEqual(snapSolo.meta.sigTotal, 1, 'meta snapshot satu baris: hanya 1 elemen cocok di seluruh dokumen');
  }

  /* ---------- 21. (1.0.10) Watchdog keras + rantai kolektor + anti-senyap diagnostik ---------- */
  // Bukti lapangan 1.0.9: (i) kelima titik uji diri MERAH — penemuan
  // tanda tangan menemukan 0 baris di halaman asli; (ii) ronde
  // "@Manohara HEI" 22:07 TIDAK menghasilkan berkas panen-gagal
  // sampai 22:10 — jalur timeout menggantung melewati batasnya
  // sendiri atau berakhir senyap. 1.0.10: watchdog keras host,
  // rantai kolektor tanda tangan -> pindai-luas -> node kalibrasi,
  // uji diri memakai rantai yang sama, dan catatan feed menyebut
  // kegagalan tulis berkas diagnostik secara eksplisit.
  assert.ok(relayJs.includes('function collectRowsWideScript('), 'relay.js harus punya kolektor cadangan pindai-luas (1.0.10)');
  assert.ok(relayJs.includes('/*mp-wide*/'), 'skrip pindai-luas harus punya penanda /*mp-wide*/');
  assert.ok(relayJs.includes('watchdog keras'), 'waitReply harus punya watchdog keras berbasis timer host (1.0.10)');
  assert.ok(relayJs.includes('Promise.race'), 'watchdog harus diadu melawan await guest (Promise.race)');
  assert.ok(relayJs.includes('rantai kolektor'), 'meta snapshot harus memuat rantai kolektor (1.0.10)');
  assert.ok(relayJs.includes("aktif = 'pindai-luas'") || relayJs.includes("aktif: 'pindai-luas'"), 'meta snapshot harus bisa mencatat kolektor aktif pindai-luas');
  assert.ok(appJs.includes('Berkas diagnostik gagal ditulis: '), 'catatan timeout wajib menyebut kegagalan tulis berkas diagnostik secara eksplisit (1.0.10)');
  assert.ok(appJs.includes('Watchdog jalur: '), 'berkas diagnostik wajib memuat status watchdog jalur (1.0.10)');
  assert.ok(appJs.includes('Kolektor aktif (polling terakhir): '), 'berkas diagnostik wajib memuat kolektor aktif (1.0.10)');
  assert.ok(appJs.includes('DIAGNOSTIK PANEN GAGAL — Muse Productive v1.0.34'), 'berkas diagnostik harus berlabel v1.0.24');
  assert.ok(appJs.includes('RANTAI YANG SAMA (1.0.10)'), 'uji diri harus terdokumentasi memakai rantai kolektor yang sama dengan ronde (1.0.10)');

  // 21a. WATCHDOG: loop polling mati total (guest tidak pernah
  // menjawab panggilan baris/jangkar) -> jalur tetap ditutup pada
  // batasnya oleh timer host, diag mencatat watchdog terpicu.
  {
    const wv = fakeWebview((w, script) => {
      if (script.includes('/*mp-observer*/')) return Promise.resolve({ ok: true, watched: 'wadah daftar pesan' });
      return new Promise(() => {}); // guest macet: tidak pernah kembali
    });
    const diagW = {};
    const mulai = Date.now();
    const hasil = await Relay.waitReply(wv, CALIB, { baseline: '', timeout: 700, interval: 10, sentText: 'halo', beforeRows: ['baris lama'], diag: diagW });
    assert.strictEqual(hasil, null, 'loop polling mati total harus tetap berakhir null, bukan menggantung selamanya');
    assert.ok(Date.now() - mulai < 3000, 'watchdog harus menutup jalur pada batas waktunya walau guest tidak pernah menjawab (butuh ' + (Date.now() - mulai) + ' ms)');
    assert.ok(/watchdog keras memutus jalur/.test(diagW.watchdog || ''), 'diag harus mencatat watchdog terpicu: ' + diagW.watchdog);
  }

  // 21a2. WATCHDOG: pemasangan pengamat yang menggantung pun tidak
  // boleh menelan jalur — watchdog memutusnya dan mencatatnya.
  {
    const wv = fakeWebview(() => new Promise(() => {}));
    const diagW2 = {};
    const mulai = Date.now();
    const hasil = await Relay.waitReply(wv, CALIB, { baseline: '', timeout: 700, interval: 10, sentText: 'halo', beforeRows: ['baris lama'], diag: diagW2 });
    assert.strictEqual(hasil, null, 'pemasangan pengamat yang menggantung harus tetap berakhir null');
    assert.ok(Date.now() - mulai < 3000, 'watchdog harus memutus pemasangan pengamat yang menggantung pada batasnya');
    assert.ok(/watchdog/.test((diagW2.observer || '') + ' ' + (diagW2.watchdog || '')), 'diag harus mencatat pemotongan watchdog saat pemasangan pengamat');
  }

  // 21b. RANTAI KOLEKTOR: tanda tangan menemukan < 2 baris (kelas
  // balasan unik, tidak ada baris lain sekelas) -> pindai-luas
  // mengambil alih dari wadah daftar pesan dan panen tetap jalan.
  {
    const sb10 = { window: {}, setTimeout, clearTimeout, console };
    vm.createContext(sb10);
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8'),
      sb10
    );
    const runGuest10 = (script, doc) => {
      const ctx = { document: doc, window: {}, console };
      vm.createContext(ctx);
      return vm.runInContext(script, ctx);
    };
    const buatBarisCampur = (cls, teks) => { const el = fakeEl('DIV', '', [fakeEl('P', teks)]); el.className = cls; return el; };
    const nodeUnik = buatBarisCampur('balon-langka', 'Balasan lama dari Luna.');
    const barisUser = buatBarisCampur('milik-pengguna', 'Halo! Perkenalan dulu ya.');
    const daftarCampur = fakeEl('DIV', '', [barisUser, nodeUnik]);
    daftarCampur.className = 'daftar-pesan';
    const inputCampur = fakeEl('TEXTAREA', '');
    const composerCampur = fakeEl('DIV', '', [inputCampur]); composerCampur.className = 'composer';
    const kolomCampur = fakeEl('DIV', '', [daftarCampur, composerCampur]); kolomCampur.className = 'kolom-chat';
    fakeEl('BODY', '', [kolomCampur]);
    const SEL_UNIK = 'body > div > div > div';
    const docCampur = {
      querySelectorAll(sel) { return sel === SEL_UNIK ? [nodeUnik] : []; },
      querySelector(sel) { return sel === '#kolom-ketik' ? inputCampur : null; }
    };
    const calibCampur = { input: '#kolom-ketik', send: '#s', reply: SEL_UNIK };
    const wvCampur = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-observer*/') || script.includes('/*mp-rows*/') || script.includes('/*mp-wide*/') || script.includes('/*mp-list*/') || script.includes('/*mp-harvest*/')) return runGuest10(script, docCampur);
      return '';
    });
    const snapCampur = await Relay.snapshotRows(wvCampur, calibCampur);
    assert.ok(Array.isArray(snapCampur.rows), 'snapshot rantai harus berhasil pada halaman berkelas unik');
    assert.deepStrictEqual(Array.from(snapCampur.rows), ['Halo! Perkenalan dulu ya.', 'Balasan lama dari Luna.'],
      'kolektor cadangan harus mengumpulkan baris wadah daftar pesan walau kelas tiap baris berbeda-beda');
    assert.ok(snapCampur.meta, 'snapshot rantai harus membawa meta');
    // 1.0.12: tingkat DAFTAR PESAN kini di atas pindai-luas —
    // pada halaman ini daftar sejati (dari kolom ketik) yang
    // menang, bukan pindai-luas seperti di 1.0.10.
    assert.strictEqual(snapCampur.meta.aktif, 'daftar pesan', 'kolektor aktif harus tercatat daftar pesan saat tanda tangan < 2 baris (1.0.12: daftar pesan di atas pindai-luas)');
    // (1.0.18: assert rantai DIKEMBALIKAN ke perilaku 1.0.16 —
    // snapshotRows berhenti di tingkat yang menang, jadi rantai
    // berhenti di 'daftar pesan'; assert 1.0.17 "selalu 3
    // tingkat" dibuang bersama panel-ketat/Tahap A.)
    assert.ok(Array.isArray(snapCampur.meta.rantai) && snapCampur.meta.rantai.length === 2, 'meta harus memuat rantai kolektor yang dicoba sampai tingkat yang menang (1.0.16: tanda tangan lalu daftar pesan)');
    assert.strictEqual(snapCampur.meta.rantai[0].nama, 'tanda tangan');
    assert.strictEqual(snapCampur.meta.rantai[0].baris, 1, 'rantai mencatat tanda tangan hanya menemukan 1 baris');
    assert.strictEqual(snapCampur.meta.rantai[1].nama, 'daftar pesan');
    assert.strictEqual(snapCampur.meta.rantai[1].baris, 2, 'rantai mencatat daftar pesan menemukan 2 baris');
    // Balasan baru tiba; panen lewat beforeSet kolektor cadangan.
    const kirimCampur = buatBarisCampur('milik-pengguna', 'Pian @Luna Maya hei');
    kirimCampur.parentElement = daftarCampur; daftarCampur.children.push(kirimCampur);
    const balasCampur = buatBarisCampur('kelas-acak-baru', 'Hei juga! Pindai-luas memanenku.');
    balasCampur.parentElement = daftarCampur; daftarCampur.children.push(balasCampur);
    const diagCampur = {};
    const hasilCampur = await Relay.waitReply(wvCampur, calibCampur, { baseline: 'Balasan lama dari Luna.', timeout: 5000, interval: 10, sentText: '@Luna Maya hei', beforeRows: snapCampur.rows, diag: diagCampur });
    assert.strictEqual(hasilCampur, 'Hei juga! Pindai-luas memanenku.', 'panen harus berhasil lewat rantai kolektor cadangan saat tanda tangan buta');
    assert.strictEqual(diagCampur.collectorAktif, 'daftar pesan', 'diag waitReply harus mencatat kolektor aktif daftar pesan (1.0.12)');
    assert.ok(/rantai kolektor/.test(diagCampur.collector || ''), 'diag waitReply harus memuat rantai kolektor');
  }

  // 21c. ANTI-SENYAP: tulis berkas diagnostik yang dipaksa gagal
  // melempar di Store (pemanggil mengubahnya menjadi catatan
  // eksplisit di feed — rumusan feed-nya diperiksa di sumber app.js
  // di atas); jalur sehat tetap benar-benar menulis berkas.
  {
    const { Store } = require('../src/store');
    const os = require('os');
    const tmpBlok = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-diag-'));
    const filePenghalang = path.join(tmpBlok, 'penghalang');
    fs.writeFileSync(filePenghalang, 'x');
    const storeJahat = new Store(filePenghalang); // "folder data" = sebuah berkas
    assert.throws(() => storeJahat.writeDiag('panen-gagal-uji.txt', 'isi'), 'writeDiag harus melempar bila folder data tidak bisa ditulis');
    const storeBaik = new Store(tmpBlok);
    const tertulis = storeBaik.writeDiag('panen-gagal-uji.txt', 'isi uji 1.0.10');
    assert.ok(tertulis && fs.existsSync(tertulis), 'writeDiag jalur sehat harus benar-benar menulis berkas diagnostik');
    assert.strictEqual(fs.readFileSync(tertulis, 'utf8'), 'isi uji 1.0.10', 'isi berkas diagnostik harus persis yang ditulis');
  }

  // 21d. Struktur jebakan berkas lapangan (bagian 20) tetap
  // terpanen lewat tingkat pertama rantai: kolektor aktif pada
  // snapshot struktur itu adalah tanda tangan, bukan cadangan.
  {
    const snapJebak = await Relay.snapshotRows(wvT, calibT);
    assert.ok(snapJebak.meta && snapJebak.meta.aktif === 'tanda tangan', 'struktur jebakan 1.0.8 harus tetap dilayani tingkat tanda tangan rantai (aktif=tanda tangan)');
  }

  /* ---------- 22. (1.0.11) Anti-beku latar + pindai-luas higienis + gerbang percakapan ---------- */
  // Bukti lapangan 1.0.10 (empat berkas panen-gagal 22:29):
  // Manohara — ruang yang paling sering TERLIHAT — lolos di ronde
  // yang sama, sementara empat webview latar gagal dengan tiga pola:
  // (Luna) kolektor tanda tangan jalan tapi balasan baru tidak
  // pernah masuk himpunan selama 34 polling, DOM seperti membeku;
  // (Dian) halaman seperti beku total, watchdog memutus jalur;
  // (Ariel + Mika) halaman mereka halaman DAFTAR situs Muse dan
  // pindai-luas menelan teks skrip Next.js dari wadah BODY.
  // 1.0.11: (A) throttling latar dimatikan + webview tidak pernah
  // display:none; (B) pindai-luas higienis + validator pola kode;
  // (C) deteksi + pemulihan "percakapan tidak terbuka".
  for (const fn of ['openConversation', 'ensureConversation']) {
    assert.strictEqual(typeof Relay[fn], 'function', 'Relay.' + fn + ' harus ada (1.0.11)');
  }
  assert.ok(relayJs.includes('function openConversationScript('), 'relay.js harus punya openConversationScript (1.0.11)');
  assert.ok(relayJs.includes('/*mp-openchat*/'), 'skrip buka percakapan harus punya penanda /*mp-openchat*/');
  assert.ok(relayJs.includes('percakapan tidak terbuka'), 'status persis "percakapan tidak terbuka" harus ada di relay (1.0.11)');
  assert.ok(relayJs.includes('__next_f'), 'validator host harus menyaring pola kode skrip halaman (1.0.11)');
  assert.ok(relayJs.includes('mengandung pola kode skrip halaman'), 'alasan penolakan pola kode harus tercatat untuk diagnostik (1.0.11)');
  assert.ok(appJs.includes("backgroundThrottling=false"), 'webview anggota wajib dibuat dengan webpreferences backgroundThrottling=false (1.0.11)');
  assert.ok(appJs.includes('Relay.sidikJariUntukPanen'), 'jalur ronde wajib menyiapkan sidik jari untuk panen (1.0.15; menggantikan gerbang sidik jari 1.0.14 + gerbang percakapan 1.0.11 + kunci URL 1.0.12/1.0.13)');
  assert.ok(!appJs.includes('Relay.ensureFingerprintConversation'), 'gerbang sidik jari 1.0.14 harus sudah DIBUANG dari app.js (1.0.15)');
  assert.ok(!appJs.includes('Percakapan tidak terbuka di ruang akun '), 'catatan blokir "Percakapan tidak terbuka" (1.0.11, diwarisi gerbang 1.0.14) TIDAK boleh ada lagi — vonis itu kini hanya status panen + berkas diagnostik, bukan penghenti jalur (1.0.15)');
  assert.ok(appJs.includes('Status percakapan: '), 'berkas diagnostik wajib memuat baris Status percakapan (1.0.11)');
  assert.ok(appJs.includes('hasil.fingerprint'), 'kalibrasi harus menyimpan sidik jari percakapan untuk penjaga panen ronde (1.0.14; menggantikan penyimpanan URL chat 1.0.11)');
  assert.ok(mainJs.includes('setBackgroundThrottling'), 'main.js wajib mematikan background throttling per webContents webview (1.0.11)');
  assert.ok(mainJs.includes('powerSaveBlocker'), 'main.js wajib memakai powerSaveBlocker selama aplikasi jalan (1.0.11)');
  assert.ok(mainJs.includes('prevent-app-suspension'), 'powerSaveBlocker harus mode prevent-app-suspension (1.0.11)');
  const cssWv = cssSrc.slice(cssSrc.indexOf('#webview-stack webview {'), cssSrc.indexOf('#webview-stack webview.active'));
  assert.ok(cssWv.length > 0 && !/display:\s*none/.test(cssWv), 'aturan webview anggota TIDAK BOLEH display:none (1.0.11): ' + cssWv);
  assert.ok(cssSrc.includes('#view-akun.hidden'), 'tampilan akun tersembunyi harus diparkir tergambar (#view-akun.hidden), bukan display:none (1.0.11)');

  const sb11 = { window: {}, setTimeout, clearTimeout, console };
  vm.createContext(sb11);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8') +
    '\n;window.__b = { collectRowsWideScript, openConversationScript };',
    sb11
  );
  const B11 = sb11.window.__b;
  const runGuest11 = (script, doc) => {
    const ctx = { document: doc, window: {}, console };
    vm.createContext(ctx);
    return vm.runInContext(script, ctx);
  };

  // 22a. PINDAI-LUAS HIGIENIS: halaman berisi elemen SCRIPT
  // berteks flight Next.js (innerText palsu meniru Chromium yang
  // mengembalikan isi skrip) — teks skrip TIDAK PERNAH jadi baris;
  // wadah daftar bersih yang menang.
  {
    const skripNext = fakeEl('SCRIPT', 'self.__next_f.push([1,"1:react.fragment"])');
    const skripRC = fakeEl('SCRIPT', '$RC("B:2","S:2")');
    const daftarW = fakeEl('DIV', '', [fakeEl('DIV', 'Halo, aku di sini.'), fakeEl('DIV', 'Siap, topiknya apa?'), fakeEl('DIV', 'Oke, kutanggapi sekarang.')]);
    const sisiW = fakeEl('DIV', 'Obrolan');
    const bodyW = fakeEl('BODY', '', [skripNext, skripRC, daftarW, sisiW]);
    const docWide = { body: bodyW, querySelector() { return null; }, querySelectorAll() { return []; } };
    const hasilWide = runGuest11(B11.collectRowsWideScript('#kolom-ketik', '.balon'), docWide);
    assert.deepStrictEqual(Array.from(hasilWide.rows), ['Halo, aku di sini.', 'Siap, topiknya apa?', 'Oke, kutanggapi sekarang.'],
      'pindai-luas higienis harus mengumpulkan baris daftar bersih dan TIDAK menelan teks skrip');
    assert.ok(!hasilWide.rows.some((r) => /__next_f|\$RC\(/.test(r)), 'tidak ada baris pindai-luas yang boleh berisi pola kode skrip');
  }

  // 22a2. WADAH BODY DITOLAK: satu-satunya wadah beranak banyak
  // adalah BODY utuh (halaman daftar) -> rows kosong + ditolak
  // 'body', bukan 18 baris sampah seperti berkas Ariel/Mika.
  {
    const bodyB = fakeEl('BODY', '', [fakeEl('DIV', 'Baris daftar obrolan satu'), fakeEl('DIV', 'Baris daftar obrolan dua'), fakeEl('SCRIPT', 'self.__next_f.push([0])')]);
    const docBody = { body: bodyB, querySelector() { return null; }, querySelectorAll() { return []; } };
    const hasilBody = runGuest11(B11.collectRowsWideScript('#kolom-ketik', '.balon'), docBody);
    assert.strictEqual(hasilBody.ditolak, 'body', 'wadah BODY utuh harus DITOLAK sebagai wadah percakapan (1.0.11)');
    assert.deepStrictEqual(Array.from(hasilBody.rows), [], 'penolakan BODY harus menghasilkan rows kosong, bukan baris sehalaman');
  }

  // 22a3. VALIDATOR HOST: pola kode tertolak di isPlausibleReply,
  // plausibleReason, dan evaluateRows (alasan tercatat); balasan
  // asli Luna dari berkas lapangan tetap lolos.
  {
    assert.strictEqual(Relay.isPlausibleReply('$RC("B:2","S:2")'), false, '"$RC(...)" (serpihan flight Next.js) harus tertolak validasi panen');
    assert.ok(/pola kode/.test(Relay.plausibleReason('self.__next_f.push([1,"x"])')), 'alasan tolak __next_f harus menyebut pola kode');
    assert.ok(/pola kode/.test(Relay.plausibleReason('window.__HATCH_GATEWAY_INIT_AT__=performance.now();')), 'alasan tolak window.__/performance.now harus menyebut pola kode');
    assert.ok(/pola kode/.test(Relay.plausibleReason('(globalThis["TURBOPACK"] || []).push({})')), 'alasan tolak TURBOPACK harus menyebut pola kode');
    const evKode = Relay.evaluateRows([], ['Pian Test', 'self.__next_f.push([0])'], 'Test');
    assert.strictEqual(evKode.candidate, null, 'baris kode skrip tidak boleh jadi kandidat balasan');
    assert.ok(/ditolak validasi: mengandung pola kode/.test(evKode.details[1].status), 'penolakan pola kode harus tercatat di rincian diagnostik: ' + evKode.details[1].status);
    assert.strictEqual(Relay.isPlausibleReply('Hei! Aku di sini, ada yang mau dibahas?'), true, 'balasan asli Luna (berkas lapangan) tidak boleh tertolak saringan pola kode');
  }

  // 22b. GERBANG PERCAKAPAN: halaman daftar (tanpa kolom ketik)
  // terdeteksi dan DIPULIHKAN lewat klik entri daftar — bukan
  // timeout umum. Klik yang tidak membuka apa pun menghasilkan
  // vonis persis "percakapan tidak terbuka", cepat.
  {
    const calibList = { input: '#kolom-ketik', send: '#s', reply: '.balon' };
    // Jalur cepat: kolom sudah ada -> terbuka tanpa klik apa pun.
    const inputSiap = fakeEl('TEXTAREA', '');
    const docSiap = { querySelector(sel) { return sel === '#kolom-ketik' ? inputSiap : null; }, querySelectorAll() { return []; } };
    const wvSiap = fakeWebview(async (w, script) => (script.includes('/*mp-probe*/') ? runGuest11(script, docSiap) : ''));
    const vonisSiap = await Relay.ensureConversation(wvSiap, calibList, {});
    assert.strictEqual(vonisSiap.ok, true, 'kolom ketik yang sudah ada harus langsung terbuka');
    assert.strictEqual(vonisSiap.cara, 'sudah terbuka', 'jalur cepat tidak boleh mengklik apa pun');

    // Halaman daftar: entri diklik -> kolom muncul -> terbuka.
    let terbuka = false;
    const inputList = fakeEl('TEXTAREA', '');
    const entri = fakeEl('A', 'Obrolan Luna Maya 2 Des, 18.09 Pesan pengguna: Halo! Perkenalan dulu');
    entri.click = () => { terbuka = true; };
    const docList = {
      body: fakeEl('BODY', '', [entri]),
      querySelector(sel) { return sel === '#kolom-ketik' ? (terbuka ? inputList : null) : null; },
      querySelectorAll(sel) {
        if (sel === '.balon') return [];
        if (sel.indexOf('listitem') !== -1) return [entri];
        return [];
      }
    };
    const wvList = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-probe*/') || script.includes('/*mp-openchat*/')) return runGuest11(script, docList);
      return '';
    });
    const bukaList = await Relay.ensureConversation(wvList, calibList, { hintText: 'Halo! Perkenalan dulu: di tim kami', hintName: 'Luna Maya', urlTimeout: 50, clickTimeout: 500, interval: 5 });
    assert.strictEqual(bukaList.ok, true, 'halaman daftar harus DIPULIHKAN lewat klik entri daftar obrolan');
    assert.ok(/klik daftar/.test(bukaList.cara), 'cara pemulihan harus tercatat klik daftar: ' + bukaList.cara);

    // Halaman daftar yang kliknya tidak membuka apa pun -> vonis
    // persis, BUKAN timeout 150 detik.
    const entriMati = fakeEl('A', 'Obrolan Biasa 1 Des Pesan pengguna: hai');
    entriMati.click = () => {};
    const docMati = {
      body: fakeEl('BODY', '', [entriMati]),
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (sel === '.balon') return [];
        if (sel.indexOf('listitem') !== -1) return [entriMati];
        return [];
      }
    };
    const wvMati = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-probe*/') || script.includes('/*mp-openchat*/')) return runGuest11(script, docMati);
      return '';
    });
    const mulaiMati = Date.now();
    const vonis = await Relay.ensureConversation(wvMati, calibList, { hintText: 'Halo! Perkenalan dulu', urlTimeout: 60, clickTimeout: 60, interval: 5 });
    assert.strictEqual(vonis.ok, false, 'daftar yang tidak bisa membuka percakapan harus gagal dengan vonis');
    assert.strictEqual(vonis.status, 'percakapan tidak terbuka', 'vonis harus persis "percakapan tidak terbuka", bukan timeout umum');
    assert.ok(Date.now() - mulaiMati < 10000, 'deteksi percakapan tidak terbuka harus cepat, bukan menunggu batas ronde');
  }

  // 22c. Struktur jebakan Luna (bagian 20) tetap terpanen lewat
  // rantai yang sama sesudah perubahan 1.0.11 (seluruh bagian 20
  // berjalan ulang di atas; di sini ditegaskan kolektor aktifnya).
  {
    const snapJebak11 = await Relay.snapshotRows(wvT, calibT);
    assert.ok(snapJebak11.meta && snapJebak11.meta.aktif === 'tanda tangan', 'struktur jebakan Luna harus tetap dilayani tanda tangan sesudah 1.0.11');
    assert.strictEqual(snapJebak11.rows.length, 6, 'struktur jebakan Luna tetap terkumpul penuh (5 baris awal + balasan baru dari bagian 20)');
  }

  /* ---------- 23. (1.0.14) Kunci sidik jari percakapan + kolektor daftar pesan sejati ---------- */
  // Bukti penentu 1.0.13 (screenshot pemilik 2026-12-03 23:43):
  // chat relay Manohara TERBUKA PENUH di webview (isi pesan
  // terlihat) tapi banner kunci tetap menolak karena URL yang
  // terbaca https://muse.ai/ — situs Muse TIDAK mengubah URL
  // saat percakapan dibuka lewat klik di dalam aplikasi webnya
  // (perutean internal SPA; URL tetap akar). Kunci berbasis URL
  // MATI sebagai diskriminator. 1.0.14 menggantinya dengan
  // SIDIK JARI percakapan: identitas struktural dari ISI
  // percakapan — anchorText (teks pesan asisten yang diklik
  // saat kalibrasi) + judul/penanda daftar obrolan + cuplikan
  // baris pertama/terakhir. Gerbang ronde memeriksa sidik jari
  // DI DALAM daftar pesan (bukan URL, bukan pratinjau daftar
  // obrolan); tidak ketemu -> klik entri daftar yang cocok ->
  // periksa ulang; tetap tidak ketemu -> vonis jujur
  // "percakapan tidak terbuka" + berkas diagnostik memuat baris
  // "Sidik jari: ketemu/tidak di daftar pesan". Kalibrasi lama
  // menurunkan sidik jarinya dari anchorText / percakapan yang
  // terbuka — tanpa kalibrasi ulang; bidang URL warisan
  // diabaikan total.
  for (const fn of ['captureFingerprint', 'checkFingerprint', 'sidikJariUntukPanen']) {
    assert.strictEqual(typeof Relay[fn], 'function', 'Relay.' + fn + ' harus ada (1.0.14/1.0.15)');
  }
  assert.strictEqual(typeof Relay.ensureFingerprintConversation, 'undefined', 'gerbang sidik jari 1.0.14 harus sudah DIBUANG dari relay (1.0.15 — ia menahan semua pengiriman di lapangan)');
  assert.ok(relayJs.includes('function collectRowsFromListScript('), 'relay.js harus punya kolektor daftar pesan sejati (1.0.12, dipertahankan)');
  assert.ok(relayJs.includes('/*mp-list*/'), 'skrip kolektor daftar harus punya penanda /*mp-list*/');
  assert.ok(relayJs.includes('async sidikJariUntukPanen('), 'relay harus punya penyiapan sidik jari untuk panen (1.0.15)');
  assert.ok(!relayJs.includes('async ensureFingerprintConversation('), 'fungsi gerbang sidik jari tidak boleh ada lagi di relay (1.0.15)');
  assert.ok(relayJs.includes('belum-ada-sidik-jari'), 'status persis belum-ada-sidik-jari harus ada di relay (1.0.14)');
  assert.ok(relayJs.includes('ketemu di daftar pesan') && relayJs.includes('tidak ketemu di daftar pesan'), 'rumusan hasil periksa sidik jari harus ada di relay (1.0.14; frasa persis gerbang "sidik jari ketemu…" pensiun bersama gerbangnya di 1.0.15 — yang hidup kini status penyiapan + diag waitReply)');
  assert.ok(!relayJs.includes('opts.lockUrl'), 'penjaga URL polling opts.lockUrl harus sudah DIBUANG (1.0.14)');
  assert.ok(!relayJs.includes('ensureLockedConversation'), 'gerbang kunci URL ensureLockedConversation harus sudah DIBUANG (1.0.14)');
  assert.ok(!relayJs.includes('diag.urlSah'), 'bidang diag URL harus sudah diganti diag sidik jari (1.0.14)');
  assert.ok(appJs.includes('Relay.sidikJariUntukPanen'), 'jalur ronde + diskusi wajib menyiapkan sidik jari untuk panen (1.0.15)');
  assert.ok(appJs.includes('Chat terkunci (sidik jari)'), 'status per akun wajib menampilkan "Chat terkunci (sidik jari)" (1.0.14)');
  assert.ok(appJs.includes('Sidik jari: '), 'berkas diagnostik wajib memuat baris "Sidik jari: ..." (1.0.14)');
  assert.ok(appJs.includes('Relay.captureFingerprint'), 'tombol kunci chat + kalibrasi harus menangkap sidik jari lewat Relay.captureFingerprint (1.0.14)');
  assert.ok(appJs.includes('belum ada sidik jari percakapan'), 'catatan panen grup wajib memuat rumusan belum ada sidik jari percakapan untuk jalur terantar-tapi-tidak-terpanen (1.0.15)');
  assert.ok(htmlSrc.includes('id="btn-akun-lock"'), 'ruang akun harus punya tombol kunci chat');
  assert.ok(htmlSrc.includes('Kunci chat yang sedang terbuka ini'), 'label tombol harus persis "Kunci chat yang sedang terbuka ini"');

  const sb14 = { window: {}, setTimeout, clearTimeout, console };
  vm.createContext(sb14);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8'), sb14);
  const runGuest14 = (script, doc) => {
    const ctx = { document: doc, window: {}, console };
    vm.createContext(ctx);
    return vm.runInContext(script, ctx);
  };
  const CALIB_FP = { input: '#kolom-ketik', send: '#s', reply: '.balon' };
  const FP_LUNA = { anchorText: 'Halo! Ada apa?', title: '', first: 'Pian halo luna', last: 'Halo! Ada apa?', at: 0 };
  // Halaman percakapan: daftar pesan + composer; URL-nya tidak
  // dimodelkan sama sekali — memang itulah pelajarannya: URL
  // tetap akar di situs asli, jadi identitasnya dari isinya.
  const buatDocPercakapan = () => {
    const input = fakeEl('TEXTAREA', '');
    const composer = fakeEl('DIV', '', [input]);
    const wadahUser = fakeEl('DIV', '', [fakeEl('P', 'Pian halo luna')]);
    const pAsst = fakeEl('P', 'Halo! Ada apa?');
    const wadahAsst = fakeEl('DIV', '', [pAsst]);
    const daftar = fakeEl('DIV', '', [wadahUser, wadahAsst]);
    const kolom = fakeEl('DIV', '', [daftar, composer]);
    const body = fakeEl('BODY', '', [kolom]);
    const doc = {
      body,
      querySelector(sel) { return sel === '#kolom-ketik' ? input : null; },
      querySelectorAll(sel) { return sel === '.balon' ? [pAsst] : []; }
    };
    return { doc, input, daftar };
  };
  // Halaman layar awal: sidebar berisi entri pratinjau + kolom
  // ketik chat baru, TANPA daftar pesan terbuka.
  const buatDocLayarAwal = (teksEntri) => {
    const input = fakeEl('TEXTAREA', '');
    const composer = fakeEl('DIV', '', [input]);
    const utama = fakeEl('DIV', '', [composer]);
    const entri = fakeEl('A', teksEntri);
    const sisi = fakeEl('DIV', '', [entri]);
    const body = fakeEl('BODY', '', [sisi, utama]);
    const doc = {
      body,
      querySelector(sel) { return sel === '#kolom-ketik' ? input : null; },
      querySelectorAll(sel) {
        if (sel.indexOf('listitem') !== -1 || sel.indexOf('a,') === 0) return [entri];
        return [];
      }
    };
    return { doc, entri };
  };

  // 23a. PERIKSA SIDIK JARI (E(c) + E(a) lolos): pratinjau
  // daftar obrolan yang MEMUAT teks kalibrasi TIDAK dihitung
  // ketemu — ketemu hanya di dalam daftar pesan.
  {
    const awal = buatDocLayarAwal('Obrolan Luna Maya 2 Des, 18.09 Pesan pengguna: Halo! Ada apa?');
    const wvAwal = fakeWebview(async (w, script) => runGuest14(script, awal.doc));
    const chkAwal = await Relay.checkFingerprint(wvAwal, CALIB_FP, FP_LUNA);
    assert.strictEqual(chkAwal.found, false, 'pratinjau daftar obrolan yang memuat teks kalibrasi TIDAK boleh dihitung sidik jari ketemu (E(c))');
    const conv = buatDocPercakapan();
    const wvConv = fakeWebview(async (w, script) => runGuest14(script, conv.doc));
    const chkConv = await Relay.checkFingerprint(wvConv, CALIB_FP, FP_LUNA);
    assert.strictEqual(chkConv.found, true, 'anchorText DI DALAM daftar pesan harus ketemu (walau URL halaman tetap akar)');
  }

  // 23b. TANGKAP SIDIK JARI (E(a)): halaman percakapan ->
  // sidik jari tersimpan (anchorText dari node kalibrasi);
  // halaman akar tanpa daftar pesan -> null (kunci ditolak).
  {
    const conv = buatDocPercakapan();
    const wvConv = fakeWebview(async (w, script) => runGuest14(script, conv.doc));
    const fp = await Relay.captureFingerprint(wvConv, CALIB_FP);
    assert.ok(fp, 'captureFingerprint harus berhasil di halaman percakapan');
    assert.strictEqual(fp.anchorText, 'Halo! Ada apa?', 'anchorText harus teks pesan asisten yang diklik saat kalibrasi');
    assert.ok([fp.first, fp.last].indexOf('Pian halo luna') !== -1 && [fp.first, fp.last].indexOf('Halo! Ada apa?') !== -1,
      'cuplikan baris pertama/terakhir harus dari daftar pesan yang sama');
    const awal = buatDocLayarAwal('Obrolan apa pun 1 Des');
    const wvAwal = fakeWebview(async (w, script) => runGuest14(script, awal.doc));
    assert.strictEqual(await Relay.captureFingerprint(wvAwal, CALIB_FP), null,
      'captureFingerprint di halaman akar tanpa daftar pesan harus null — kunci DITOLAK (E(a))');
  }

  // 23c. PENYIAPAN SIDIK JARI UNTUK PANEN (1.0.15, menulis
  // ulang uji gerbang 1.0.14): penyiapan TIDAK PERNAH
  // mengembalikan vonis boleh/tidak-boleh kirim — ia hanya
  // mengembalikan bahan penjaga panen. Tanpa sidik jari +
  // layar awal -> { fingerprint: null, status persis
  // 'belum-ada-sidik-jari' } TANPA melempar dan TANPA
  // menyentuh halaman; sidik jari tersimpan + percakapan
  // terbuka -> found:true; sidik jari tersimpan + halaman
  // BUKAN percakapannya -> fingerprint tetap dibawa dengan
  // found:false (penjaga waitReply yang mengurus sisanya);
  // warisan anchorText polos (+ URL akar warisan yang
  // diabaikan) -> terbaca sebagai sidik jari.
  {
    const awal = buatDocLayarAwal('Obrolan Biasa 1 Des');
    const wvAwal = fakeWebview(async (w, script) => runGuest14(script, awal.doc));
    const sjAwal = await Relay.sidikJariUntukPanen(wvAwal, CALIB_FP);
    assert.strictEqual(sjAwal.fingerprint, null, 'tanpa sidik jari di layar awal: penyiapan mengembalikan fingerprint null (bukan vonis larangan kirim)');
    assert.strictEqual(sjAwal.status, 'belum-ada-sidik-jari', 'status harus persis belum-ada-sidik-jari');
    assert.strictEqual(sjAwal.found, false);

    const conv = buatDocPercakapan();
    const wvConv = fakeWebview(async (w, script) => runGuest14(script, conv.doc));
    const calibFp = Object.assign({}, CALIB_FP, { fingerprint: FP_LUNA });
    const sjConv = await Relay.sidikJariUntukPanen(wvConv, calibFp);
    assert.ok(sjConv.fingerprint && sjConv.fingerprint.anchorText === 'Halo! Ada apa?', 'sidik jari tersimpan harus terbawa untuk penjaga panen');
    assert.strictEqual(sjConv.found, true, 'sidik jari tersimpan + percakapan terbuka harus ketemu di daftar pesan');
    assert.strictEqual(sjConv.status, 'ketemu di daftar pesan');

    const sjAwalFp = await Relay.sidikJariUntukPanen(wvAwal, calibFp);
    assert.ok(sjAwalFp.fingerprint, 'sidik jari tersimpan tetap dibawa walau halaman yang terbuka bukan percakapannya');
    assert.strictEqual(sjAwalFp.found, false, 'di layar awal sidik jari tidak ketemu — tapi itu hanya status panen, BUKAN larangan kirim');
    assert.strictEqual(sjAwalFp.status, 'tidak ketemu di daftar pesan');

    const calibWarisan = Object.assign({}, CALIB_FP, { anchorText: 'Halo! Ada apa?', url: 'https://muse.ai/' });
    const sjWarisan = await Relay.sidikJariUntukPanen(wvConv, calibWarisan);
    assert.ok(sjWarisan.fingerprint && sjWarisan.fingerprint.anchorText === 'Halo! Ada apa?', 'anchorText kalibrasi lama harus dibaca sebagai sidik jari (URL akar warisannya diabaikan)');
    assert.strictEqual(sjWarisan.found, true);
  }

  // 23d. ANTAR DULU (regresi penentu 1.0.15, syarat (a)):
  // webview di LAYAR AWAL dan penyiapan sidik jari
  // mengembalikan "tidak ketemu / belum ada" — ronde TETAP
  // mengantar: sendWithRetry pada webview yang sama TIDAK
  // melempar dan skrip antar (isi kolom) benar-benar
  // terpanggil. Inilah perilaku yang hilang di 1.0.14:
  // gerbangnya menahan kelima akun sampai nol pesan terkirim
  // (bukti lapangan ronde 00:17, chat tiap akun kosong).
  {
    let fills = 0;
    const wvRumah = fakeWebview(async (w, script) => {
      if (isProbe(script)) return true; // kolom ketik chat baru memang ada di layar awal
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return null; // tidak ada daftar pesan terbuka di layar awal
      if (script.includes('/*mp-wide*/')) return { rows: ['Obrolan Buka obrolan', 'Kirim pesan'], wadah: 'DIV.akar (2 anak)' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      if (isEnter(script)) return { ok: true };
      if (isVerify(script)) return true;
      if (isFill(script)) { fills += 1; return { ok: true, value: 'Test' }; }
      if (isClick(script)) return { ok: true };
      return '';
    });
    const sjRumah = await Relay.sidikJariUntukPanen(wvRumah, CALIB_FP);
    assert.strictEqual(sjRumah.fingerprint, null, 'di layar awal penyiapan tidak menghasilkan sidik jari');
    assert.strictEqual(sjRumah.status, 'belum-ada-sidik-jari');
    await Relay.sendWithRetry(wvRumah, CALIB_FP, 'Test'); // TIDAK boleh melempar
    assert.ok(fills >= 1, 'skrip antar (isi kolom) WAJIB tetap terpanggil walau sidik jari tidak ada — antar tidak boleh menunggu sidik jari');
    assert.strictEqual(wvRumah.reloadCount, 0, 'antar pertama di layar awal langsung berhasil tanpa antar ulang');
  }

  // 23e. KASUS LUNA + PENJAGA SIDIK JARI POLLING: kolektor
  // DAFTAR PESAN SEJATI (diturunkan dari kolom ketik
  // kalibrasi, tanda tangan buta total) memanen balasan baru
  // yang tiba sebagai wadah SAUDARA baru di daftar yang sama;
  // waitReply membawa sidik jari (mode ketat) dan diag
  // mencatat sidik jari ketemu di daftar pesan.
  {
    const inputL = fakeEl('TEXTAREA', '');
    const composerL = fakeEl('DIV', '', [inputL]);
    const wadahUser = fakeEl('DIV', '', [fakeEl('P', 'Pian halo luna')]);
    const wadahAsst = fakeEl('DIV', '', [fakeEl('P', 'Halo! Ada apa?')]);
    const daftarL = fakeEl('DIV', '', [wadahUser, wadahAsst]);
    const kolomL = fakeEl('DIV', '', [daftarL, composerL]);
    const bodyL = fakeEl('BODY', '', [kolomL]);
    const docL = {
      body: bodyL,
      querySelector(sel) { return sel === '#kolom-ketik' ? inputL : null; },
      querySelectorAll() { return []; } // selector balasan kalibrasi tidak menemukan apa pun: tanda tangan buta
    };
    const wvL = fakeWebview(async (w, script) => runGuest14(script, docL));
    const calibL = Object.assign({}, CALIB_FP, { fingerprint: FP_LUNA });
    const snapL = await Relay.snapshotRows(wvL, calibL);
    assert.ok(Array.isArray(snapL.rows), 'snapshot daftar pesan harus berhasil walau tanda tangan buta');
    assert.deepStrictEqual(Array.from(snapL.rows), ['Pian halo luna', 'Halo! Ada apa?'],
      'kolektor daftar harus mengumpulkan wadah-wadah pesan dari daftar yang diturunkan dari kolom ketik');
    assert.strictEqual(snapL.meta.aktif, 'daftar pesan', 'kolektor aktif harus daftar pesan saat tanda tangan buta');
    const wadahKirim = fakeEl('DIV', '', [fakeEl('P', 'Test test')]);
    wadahKirim.parentElement = daftarL; daftarL.children.push(wadahKirim);
    const wadahBalas = fakeEl('DIV', '', [fakeEl('P', 'Oke, aman. Balasan baru Luna.')]);
    wadahBalas.parentElement = daftarL; daftarL.children.push(wadahBalas);
    const diagL = {};
    const hasilL = await Relay.waitReply(wvL, calibL, {
      baseline: 'Halo! Ada apa?', timeout: 8000, interval: 10,
      sentText: 'Test test', beforeRows: snapL.rows, diag: diagL, fingerprint: FP_LUNA
    });
    assert.strictEqual(hasilL, 'Oke, aman. Balasan baru Luna.', 'balasan baru di wadah saudara daftar yang sama harus terpanen lewat kolektor daftar');
    assert.strictEqual(diagL.sidikJari, 'ketemu di daftar pesan', 'diag waitReply harus mencatat sidik jari ketemu di daftar pesan (1.0.14)');
    assert.strictEqual(diagL.collectorAktif, 'daftar pesan', 'diag harus mencatat kolektor aktif daftar pesan');
  }

  // 23f. ATUR PROFIL BOS (1.0.12): entri pengaturan profil
  // pengguna sendiri sejajar "Atur akun" anggota (pipa foto yang
  // sama), nama + foto Bos tampil di feed lewat avatarInner/
  // avatarStyle yang sama dengan anggota, dan teks relay TIDAK
  // memakai nama tampil Bos (label pengirim tetap "Pian").
  // Persistensinya diuji di store.test.js bagian 7.
  assert.ok(appJs.includes('function promptEditOwner('), 'app.js harus punya modal Atur profil Bos (1.0.12)');
  assert.ok(appJs.includes("$('#btn-owner-edit')"), 'tombol Atur profil Bos harus terikat di bind() (1.0.12)');
  assert.ok(htmlSrc.includes('id="btn-owner-edit"'), 'header grup harus punya tombol #btn-owner-edit (1.0.12)');
  assert.ok(htmlSrc.includes('Atur profil Bos'), 'label tombol harus "Atur profil Bos" (1.0.12)');
  assert.ok(appJs.includes('avatarInner(state.owner)'), 'pesan Bos di feed harus dirender dengan avatarInner(state.owner) — foto tampil seperti anggota (1.0.12)');
  assert.ok(appJs.includes('avatarStyle(state.owner)'), 'pesan Bos di feed harus memakai avatarStyle(state.owner) (1.0.12)');
  assert.ok(!kirimBody.includes('state.owner.name'), 'teks relay tidak boleh memakai nama tampil Bos — label pengirim relay tetap "Pian" (1.0.12)');

  /* ---------- 24. (1.0.14) Fungsi murni sidik jari + panen ketat anti-salah-ambil ---------- */
  // Warisan 1.0.13 yang PERTAHAN: validator daftar nama berkas
  // (kasus "balasan" palsu Manohara) + evaluateRows mode
  // ketat. Yang BERUBAH: pemicu mode ketat bukan lagi URL
  // terkunci sah (mekanisme itu mati — URL tidak berubah antar
  // percakapan), melainkan SIDIK JARI percakapan yang dibawa
  // jalur (opts.fingerprint) — disiapkan Relay.sidikJariUntukPanen
  // (1.0.15; di 1.0.14 disiapkan gerbangnya, yang kini dibuang)
  // membuktikan percakapan yang benar yang terbuka.
  assert.strictEqual(typeof Relay.fingerprintFromCalib, 'function', 'Relay.fingerprintFromCalib harus ada (1.0.14)');
  assert.strictEqual(typeof Relay.fingerprintMatchesRows, 'function', 'Relay.fingerprintMatchesRows harus ada (1.0.14)');
  assert.ok(relayJs.includes('function fingerprintFromCalib('), 'relay.js harus punya fungsi murni fingerprintFromCalib (1.0.14)');
  assert.ok(relayJs.includes('pola daftar nama berkas'), 'validator host harus menolak pola daftar nama berkas dengan alasan tercatat (1.0.13, dipertahankan)');
  assert.ok(relayJs.includes('anti-salah-ambil'), 'relay harus memuat aturan anti-salah-ambil (1.0.13, dipertahankan)');
  assert.ok(appJs.includes('function sidikJariCalib('), 'app.js harus menilai sidik jari lewat Relay.fingerprintFromCalib (1.0.14)');
  assert.ok(appJs.includes('Chat belum dikunci.'), 'penolakan tombol kunci harus tertulis jelas di ruang akun (1.0.13, dipertahankan)');
  assert.ok(appJs.includes('sidik jari tidak disimpan'), 'kunci/kalibrasi di halaman bukan percakapan tidak boleh menyimpan sidik jari — dan banner menyatakannya (1.0.14)');
  assert.ok(appJs.includes('Sidik jari: '), 'berkas diagnostik wajib memuat baris "Sidik jari: ketemu/tidak di daftar pesan" (1.0.14)');

  // 24a. Fungsi murni sidik jari: sumber fingerprint /
  // anchorText warisan; URL warisan diabaikan; pencocokan
  // baris ternormalisasi.
  {
    const dariFp = Relay.fingerprintFromCalib({ fingerprint: FP_LUNA, url: 'https://muse.ai/' });
    assert.ok(dariFp && dariFp.anchorText === 'Halo! Ada apa?', 'sidik jari tersimpan harus terbaca (URL akar di sampingnya diabaikan)');
    const dariWarisan = Relay.fingerprintFromCalib({ anchorText: 'Halo! Ada apa?', url: 'https://muse.ai/thread/afd06554-467a-4f6f-981c-7a7c50250df6' });
    assert.ok(dariWarisan && dariWarisan.anchorText === 'Halo! Ada apa?', 'anchorText kalibrasi lama harus diturunkan menjadi sidik jari');
    assert.strictEqual(Relay.fingerprintFromCalib({ url: 'https://muse.ai/thread/afd06554-467a-4f6f-981c-7a7c50250df6' }), null,
      'URL SAH sekalipun BUKAN sidik jari — URL tidak lagi identitas percakapan (1.0.14)');
    assert.strictEqual(Relay.fingerprintFromCalib({}), null, 'kalibrasi kosong tidak punya sidik jari');
    assert.strictEqual(Relay.fingerprintFromCalib(null), null, 'null tidak punya sidik jari');
    assert.strictEqual(Relay.fingerprintFromCalib({ anchorText: 'ab' }), null, 'anchorText terlalu pendek bukan sidik jari sah');
    assert.strictEqual(Relay.fingerprintMatchesRows(FP_LUNA, ['Pian halo luna', 'Halo! Ada apa?']), true, 'anchor di dalam baris daftar = ketemu');
    assert.strictEqual(Relay.fingerprintMatchesRows(FP_LUNA, ['Obrolan Luna Maya Pesan pengguna: Halo! Ada apa?']), true,
      'pencocokan murni sendiri netral — yang melarang pratinjau adalah checkFingerprint (sumber barisnya), dibuktikan di 23a');
    assert.strictEqual(Relay.fingerprintMatchesRows(FP_LUNA, ['Pian halo luna', 'Siap, mulai sekarang aku Niskala.']), false, 'anchor tidak ada di baris = tidak ketemu');
    assert.strictEqual(Relay.fingerprintMatchesRows(FP_LUNA, ['halo!   ada apa?']), true, 'pencocokan melipat spasi + huruf besar/kecil');
    assert.strictEqual(Relay.fingerprintMatchesRows(null, ['Halo! Ada apa?']), false, 'tanpa sidik jari tidak ada yang ketemu');
  }

  // 24b. VALIDATOR daftar nama berkas (kasus Manohara) +
  // evaluateRows mode ketat (baris gabungan memuat teks
  // terkirim) — persis 1.0.13, dipertahankan.
  {
    const daftarBerkas = 'panen-gagal-luna-maya-2026-12-03T15-29-01.txt panen-gagal-ariel-tatum-2026-12-03T15-29-01.txt panen-gagal-mika-tambayong-2026-12-03T15-29-01.txt Kirim pesan';
    assert.strictEqual(Relay.isPlausibleReply(daftarBerkas), false, 'daftar nama berkas (kasus Manohara 1.0.12) harus tertolak validasi panen');
    assert.ok(/daftar nama berkas/.test(Relay.plausibleReason(daftarBerkas)), 'alasan tolak daftar berkas harus tercatat: ' + Relay.plausibleReason(daftarBerkas));
    assert.strictEqual(Relay.isPlausibleReply('Berkas panen-gagal-luna.txt sudah kubaca, isinya jelas kok.'), true, 'balasan yang menyebut SATU berkas tetap sah');

    const beforeAgg = ['Kirim pesan'];
    const nowAgg = ['Selamat pagi semua', 'Obrolan Buka obrolan Pesan pengguna: Selamat pagi semua Kirim pesan'];
    // 1.0.16 MENUTUP lubang mode longgar ini: baris gabungan
    // daftar obrolan kini ditolak VALIDATOR di semua mode (bukan
    // hanya mode ketat) — balasan chat asli tidak pernah memuat
    // "Pesan pengguna:" / "Buka obrolan", jadi tidak ada balasan
    // sah yang ikut tertolak. Assert lama (kandidat = baris
    // gabungan) ditulis ulang terbuka mengikuti penutupan ini.
    const evLonggar = Relay.evaluateRows(beforeAgg, nowAgg, 'Selamat pagi semua');
    assert.strictEqual(evLonggar.candidate, null, 'mode longgar 1.0.16: baris gabungan daftar obrolan TIDAK boleh jadi kandidat — validator menutup lubang kasus Manohara di semua mode');
    assert.ok(/daftar obrolan\/sidebar/.test(evLonggar.details[1].status), 'penolakan validator baris gabungan harus tercatat alasannya di rincian: ' + evLonggar.details[1].status);
    const evKetat = Relay.evaluateRows(beforeAgg, nowAgg, 'Selamat pagi semua', { strict: true });
    assert.strictEqual(evKetat.candidate, null, 'mode ketat: baris yang memuat teks terkirim sebagai bagiannya TIDAK boleh jadi kandidat');
    assert.ok(/anti-salah-ambil/.test(evKetat.details[1].status), 'penolakan mode ketat harus tercatat alasannya di rincian: ' + evKetat.details[1].status);
  }

  // 24c. PANEN KETAT SUMBER KOLEKTOR: kandidat dari
  // pindai-luas TIDAK PERNAH diterima saat jalur membawa
  // sidik jari (pindai-luas hanya diagnostik); kontrol tanpa
  // sidik jari menerima kandidat yang sama — gerbang
  // sumberlah yang menahannya. Diag mencatat hasil periksa
  // sidik jarinya.
  {
    const mkWvWide = () => fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return null;
      if (script.includes('/*mp-wide*/')) return { rows: w._rows, wadah: 'DIV.relative.flex.h-full.overflow-hidden (3 anak)' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const beforeWide = ['Obrolan Buka obrolan dan obrolan selingan Telepon Undang Luna Maya', 'Kirim pesan'];
    const rowsWide = beforeWide.concat(['Siap Bos, aku jawab sekarang juga.']);
    const wvKetat = mkWvWide(); wvKetat._rows = rowsWide;
    const diagKetat = {};
    const hasilKetat = await Relay.waitReply(wvKetat, CALIB, { baseline: '', timeout: 700, interval: 10, sentText: 'Test', beforeRows: beforeWide, diag: diagKetat, fingerprint: FP_LUNA, skipObserver: true });
    assert.strictEqual(hasilKetat, null, 'kandidat pindai-luas tidak boleh diterima saat jalur membawa sidik jari (anti-salah-ambil)');
    assert.strictEqual(diagKetat.sidikJari, 'tidak ketemu di daftar pesan', 'diag waitReply harus mencatat sidik jari tidak ketemu di daftar pesan');
    assert.ok(diagKetat.rowsDetail.some((d) => /anti-salah-ambil/.test(d.status)), 'penolakan sumber kolektor harus tercatat di rincian diagnostik');
    const wvLonggar = mkWvWide(); wvLonggar._rows = rowsWide;
    const hasilLonggar = await Relay.waitReply(wvLonggar, CALIB, { baseline: '', timeout: 7000, interval: 10, sentText: 'Test', beforeRows: beforeWide, diag: {}, skipObserver: true });
    assert.strictEqual(hasilLonggar, 'Siap Bos, aku jawab sekarang juga.', 'kontrol: tanpa sidik jari, kandidat pindai-luas tetap diterima seperti 1.0.12');
  }

  // 24d. Kandidat DAFTAR PESAN tetap terpanen dalam mode
  // ketat (pasangan 24c) — gerbang sumber hanya menahan
  // pindai-luas / node kalibrasi, bukan daftar pesan / tanda
  // tangan. Kasus Luna bagian 23e juga berjalan dalam mode
  // ketat yang sama dan tetap lolos di atas.
  {
    const wvListK = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return { rows: w._rows, listDesc: 'DIV.daftar (3 anak)', cara: 'daftar diturunkan dari kolom ketik kalibrasi' };
      if (script.includes('/*mp-wide*/')) return { rows: [], wadah: '' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const beforeListK = ['Pian halo luna', 'Halo! Ada apa?'];
    wvListK._rows = beforeListK.concat(['Oke, aman. Balasan baru Luna.']);
    const diagListK = {};
    const hasilListK = await Relay.waitReply(wvListK, CALIB, { baseline: 'Halo! Ada apa?', timeout: 7000, interval: 10, sentText: 'halo luna', beforeRows: beforeListK, diag: diagListK, fingerprint: FP_LUNA, skipObserver: true });
    assert.strictEqual(hasilListK, 'Oke, aman. Balasan baru Luna.', 'kandidat daftar pesan yang sah harus tetap terpanen dalam mode ketat');
    assert.strictEqual(diagListK.collectorAktif, 'daftar pesan', 'diag harus mencatat kolektor aktif daftar pesan');
    assert.strictEqual(diagListK.sidikJari, 'ketemu di daftar pesan', 'diag harus mencatat sidik jari ketemu di daftar pesan');
  }

  /* ---------- 25. (1.0.15) Bentuk data kalibrasi warisan + tangkap otomatis + pembeda catatan panen ---------- */
  // TEMUAN BENTUK DATA (bukti lapangan ronde 00:17, vonis
  // gerbang kelima akun persis sama "belum ada sidik jari
  // percakapan"): kode kalibrasi SEMUA versi menulis kalibrasi
  // sebagai { input, send, reply, at } — tiga SELECTOR string +
  // cap waktu. Teks balon balasan TIDAK PERNAH tersimpan, jadi
  // penurunan sidik jari dari data tersimpan MUSTAHIL untuk
  // kalibrasi warisan asli (fingerprintFromCalib jujur
  // mengembalikan null), dan obatnya adalah menangkap teksnya
  // dari DOM hidup. 25a membuktikan keduanya dengan bentuk
  // data warisan yang REALISTIS (persis yang kode kalibrasi
  // tulis: selector untuk dokumen yang sama + at).
  {
    const calibWarisanRealistis = { input: '#kolom-ketik', send: '#s', reply: '.balon', at: 1735689600000 };
    assert.strictEqual(Relay.fingerprintFromCalib(calibWarisanRealistis), null,
      'kalibrasi warisan realistis (hanya selector + at) TIDAK memuat teks jangkar — penurun data tersimpan wajib jujur null');
    const conv = buatDocPercakapan();
    const wvConv = fakeWebview(async (w, script) => runGuest14(script, conv.doc));
    const sjTurun = await Relay.sidikJariUntukPanen(wvConv, calibWarisanRealistis);
    assert.ok(sjTurun.fingerprint, 'penyiapan harus menghasilkan sidik jari untuk kalibrasi warisan dari percakapan yang terbuka');
    assert.strictEqual(sjTurun.derived, true, 'sidik jari dari kalibrasi warisan harus tercatat derived');
    assert.strictEqual(sjTurun.fingerprint.anchorText, 'Halo! Ada apa?', 'anchorText harus teks node balasan kalibrasi yang dibaca dari DOM hidup');
    assert.strictEqual(sjTurun.found, true, 'sidik jari turunan langsung ketemu di daftar pesan yang sama');
  }

  // 25b. TANGKAP OTOMATIS DI UJI DIRI (sumber): ruang akun
  // yang terdeteksi membuka percakapan (snapshot >= 2 baris)
  // menangkap sidik jarinya sendiri — pemilik tidak perlu
  // menekan tombol kunci dan tidak perlu kalibrasi ulang.
  {
    const cekBody = appJs.slice(appJs.indexOf('async function cekDiriAnggota('), appJs.indexOf('/* ================= Kalibrasi'));
    assert.ok(cekBody.includes('TANGKAP SIDIK JARI OTOMATIS'), 'cekDiriAnggota harus memuat jalur tangkap sidik jari otomatis (1.0.15)');
    assert.ok(cekBody.includes('await Relay.captureFingerprint(wv, calib)'), 'tangkap otomatis harus memakai Relay.captureFingerprint dari DOM hidup');
    assert.ok(cekBody.includes('calib.fingerprint = fpAuto'), 'hasil tangkap otomatis harus disimpan ke kalibrasi akun');
    assert.ok(cekBody.includes('calib.anchorText = fpAuto.anchorText'), 'anchorText hasil tangkap otomatis harus ikut disimpan supaya ronde berikutnya membacanya sebagai sidik jari tersimpan');
  }

  // 25c. PEMBEDA CATATAN PANEN (sumber): catatan timeout fase
  // panen membedakan "pesan terantar, balasan tidak terpanen
  // (sidik jari tidak ketemu)" dan "(belum ada sidik jari
  // percakapan)" dari gagal antar dan dari "belum menjawab".
  assert.ok(kirimBody.includes('pesan terantar, balasan tidak terpanen (sidik jari tidak ketemu'), 'catatan panen wajib punya varian terantar-tidak-terpanen sebab sidik jari tidak ketemu (1.0.15)');
  assert.ok(kirimBody.includes('pesan terantar, balasan tidak terpanen (belum ada sidik jari percakapan'), 'catatan panen wajib punya varian terantar-tidak-terpanen sebab belum ada sidik jari (1.0.15)');
  assert.ok(kirimBody.includes('Pesan gagal diantar ke '), 'catatan gagal antar tetap rumusan tersendiri, tidak tercampur varian terantar (1.0.15)');

  /* ---------- 26. (1.0.16) Pemanen baca balon balesan: turunan daftar dari struktur hidup + validator + dump DOM ---------- */
  // BUKTI LAPANGAN 1.0.15 (ronde "Test" Grup Produksi 2026-12-04
  // 01:14–01:17): kirim realtime ke berlima, panen 0 dari 5;
  // bacaan terakhir "Kirim pesan" / gumpalan daftar obrolan,
  // padahal screenshot ruang Luna 01:19 membuktikan percakapan
  // TERBUKA dan balesannya ADA di chat yang benar ("Masuk, aman
  // kok 😄", "Masuk lagi, aman 😄", "Masuk, aman. Jam segini masih
  // ngetes aja 😄"). Berkas lapangan 1.0.12 (Luna 16-16-50):
  // daftar pesan=1 baris -> pindai-luas memilih wadah akar yang
  // barisnya gumpalan sidebar + "Kirim pesan"; pengamat menempel
  // di elemen header (0 sinyal). Akarnya di mpListFromInput
  // 1.0.12: `if (best) break` berhenti di tingkat leluhur
  // PERTAMA yang punya saudara berteks, dan peringkatnya hanya
  // jumlah simpul berteks — saudara tingkat composer / wadah akar
  // menang sebelum daftar pesan asli diperiksa.
  // 26a. Validator menolak placeholder + gumpalan daftar obrolan.
  {
    assert.strictEqual(Relay.isPlausibleReply('Kirim pesan'), false, '"Kirim pesan" (placeholder kolom ketik, bacaan terakhir 1.0.15) harus tertolak validasi panen');
    assert.ok(/placeholder kolom ketik/.test(Relay.plausibleReason('Kirim pesan')), 'alasan tolak "Kirim pesan" harus menyebut placeholder kolom ketik: ' + Relay.plausibleReason('Kirim pesan'));
    assert.strictEqual(Relay.isPlausibleReply('Tulis pesan'), false, '"Tulis pesan" (placeholder kolom ketik) harus tertolak validasi panen');
    const blobSidebar = 'Obrolan Buka obrolan dan obrolan selingan Telepon Undang Luna Maya 17 Nov, 13.03 Pesan asisten: Siap bre, nanti aja kala';
    assert.strictEqual(Relay.isPlausibleReply(blobSidebar), false, 'gumpalan daftar obrolan lapangan (bacaan terakhir Manohara 1.0.15) harus tertolak validasi panen');
    assert.ok(/daftar obrolan\/sidebar/.test(Relay.plausibleReason(blobSidebar)), 'alasan tolak gumpalan harus menyebut daftar obrolan/sidebar: ' + Relay.plausibleReason(blobSidebar));
    assert.strictEqual(Relay.isPlausibleReply('Pesan pengguna: halo luna'), false, 'baris pratinjau "Pesan pengguna:" harus tertolak');
    assert.strictEqual(Relay.isPlausibleReply('Masuk, aman. Jam segini masih ngetes aja 😄'), true, 'balasan asli Luna (ronde 1.0.15) harus lolos validasi panen');
    assert.strictEqual(Relay.isPlausibleReply('Masuk, aman kok 😄'), true, 'balasan asli Luna yang pendek harus lolos validasi panen');
  }

  // 26b. evaluateRows: gumpalan + placeholder tidak pernah jadi
  // kandidat; balasan asli sesudahnya tetap terpanen.
  {
    const ev = Relay.evaluateRows(
      ['Test test', 'Masuk, aman kok 😄'],
      ['Test test', 'Masuk, aman kok 😄', 'Test', 'Obrolan Buka obrolan dan obrolan selingan Telepon Undang Luna Maya 17 Nov, 13.03 Pesan asisten: Siap bre, nanti aja kala', 'Kirim pesan', 'Masuk, aman. Jam segini masih ngetes aja 😄'],
      'Test'
    );
    assert.strictEqual(ev.candidate, 'Masuk, aman. Jam segini masih ngetes aja 😄', 'balasan asli sesudah gumpalan + placeholder harus jadi kandidat');
    assert.ok(/daftar obrolan\/sidebar/.test(ev.details[3].status), 'gumpalan daftar obrolan harus tercatat ditolak validasi: ' + ev.details[3].status);
    assert.ok(/placeholder kolom ketik/.test(ev.details[4].status), 'placeholder "Kirim pesan" harus tercatat ditolak validasi: ' + ev.details[4].status);
  }

  // Fixture tata letak halaman asli (dari screenshot ruang Luna
  // 01:19): kolom percakapan tengah yang sempit + panel tugas di
  // kanan + sidebar daftar obrolan di kiri; di bawah kolom ketik
  // ada petunjuk ("Muse bisa salah, periksa lagi") sebagai UMPAN
  // tingkat composer — persis saudara yang dimenangkan
  // `if (best) break` 1.0.12. Sidebar sengaja dibuat BISA-SCROLL
  // juga (umpan kedua): daftar pesan harus menang lewat tingkat
  // + node balasan, bukan sekadar bisa-scroll.
  const sb16 = { window: {}, setTimeout, clearTimeout, console };
  vm.createContext(sb16);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../src/renderer/relay.js'), 'utf8') +
    '\n;window.__b = { collectRowsFromListScript, installObserverScript };',
    sb16
  );
  const B16 = sb16.window.__b;
  const runGuest16 = (script, doc) => {
    const ctx = { document: doc, window: {}, console };
    vm.createContext(ctx);
    return vm.runInContext(script, ctx);
  };
  const buatDocTataLetakAsli = (tandaTanganButa) => {
    const input = fakeEl('TEXTAREA', '');
    const petunjuk = fakeEl('DIV', 'Muse bisa salah, periksa lagi');
    const composer = fakeEl('DIV', '', [petunjuk, input]); composer.className = 'composer';
    const balonUser = (teks) => { const el = fakeEl('DIV', '', [fakeEl('P', teks)]); el.className = 'balon pemilik'; return el; };
    const balonAsst = (teks) => { const el = fakeEl('DIV', '', [fakeEl('P', teks)]); el.className = 'balon balasan'; return el; };
    const b1 = balonUser('Test test');
    const b2 = balonAsst('Masuk, aman kok 😄');
    const b3 = balonUser('Test');
    const b4 = balonAsst('Masuk, aman. Jam segini masih ngetes aja 😄');
    const daftar = fakeEl('DIV', '', [b1, b2, b3, b4]); daftar.className = 'daftar-pesan';
    daftar.scrollHeight = 1500; daftar.clientHeight = 600; // region scrollable
    const kepala = fakeEl('DIV', 'Luna Maya'); kepala.className = 'kepala-chat';
    const kolom = fakeEl('DIV', '', [kepala, daftar, composer]); kolom.className = 'kolom-chat';
    const pratinjau1 = fakeEl('A', 'Obrolan Buka obrolan dan obrolan selingan Telepon Undang Luna Maya 17 Nov, 13.03 Pesan asisten: Siap bre, nanti aja kala');
    const pratinjau2 = fakeEl('A', 'Obrolan Rapat darurat 2 Des, 09.11 Pesan pengguna: halo');
    const sisi = fakeEl('DIV', '', [pratinjau1, pratinjau2]); sisi.className = 'sidebar';
    sisi.scrollHeight = 2000; sisi.clientHeight = 800; // sidebar JUGA bisa-scroll: umpan
    const tugas1 = fakeEl('DIV', 'Clone trash instead of emptying it');
    const tugas2 = fakeEl('DIV', 'Riset hook video pendek');
    const panel = fakeEl('DIV', '', [tugas1, tugas2]); panel.className = 'panel-tugas';
    const akar = fakeEl('DIV', '', [sisi, kolom, panel]); akar.className = 'tata-letak';
    const body = fakeEl('BODY', '', [akar]);
    const doc = {
      body,
      title: 'Obrolan Luna Maya',
      querySelector(sel) {
        if (sel === '#kolom-ketik') return input;
        if (sel === '.balon-balasan' && !tandaTanganButa) return b4.children[0]; // node balasan kalibrasi: <P> di balon terakhir
        return null;
      },
      querySelectorAll(sel) { return (sel === '.balon-balasan' && !tandaTanganButa) ? [b2.children[0], b4.children[0]] : []; }
    };
    return { doc, daftar, input, b4 };
  };

  // 26c. Turunan daftar pada tata letak asli: daftar pesan yang
  // menang — bukan umpan petunjuk, bukan sidebar, bukan panel.
  {
    const fx = buatDocTataLetakAsli(false);
    const hasilList = runGuest16(B16.collectRowsFromListScript('#kolom-ketik', '.balon-balasan'), fx.doc);
    assert.ok(hasilList, 'kolektor daftar harus menemukan daftar pesan pada tata letak asli');
    assert.ok(/daftar-pesan/.test(hasilList.listDesc), 'wadah terpilih harus daftar pesan asli, bukan sidebar/panel/umpan: ' + hasilList.listDesc);
    assert.deepStrictEqual(Array.from(hasilList.rows), ['Test test', 'Masuk, aman kok 😄', 'Test', 'Masuk, aman. Jam segini masih ngetes aja 😄'],
      'baris kolektor daftar harus 4 pesan percakapan persis (bukan gumpalan sidebar / placeholder)');
    assert.ok(Array.isArray(hasilList.candidates) && hasilList.candidates.length >= 4, 'turunan harus mencatat wadah kandidat untuk dump DOM');
    assert.ok(hasilList.candidates.some((c) => c.terpilih && /daftar-pesan/.test(c.desc)), 'kandidat terpilih harus daftar pesan');
    assert.ok(hasilList.candidates.some((c) => !c.terpilih && /sidebar/.test(c.desc)), 'sidebar harus tercatat sebagai kandidat yang TIDAK terpilih');
    assert.deepStrictEqual(Array.from(hasilList.dropped), [], 'tidak ada baris yang dibuang pada percakapan bersih');
    // Baris placeholder di dalam daftar ikut dibuang dengan alasan.
    const fxSampah = buatDocTataLetakAsli(false);
    const barisSampah = fakeEl('DIV', 'Kirim pesan');
    barisSampah.parentElement = fxSampah.daftar; fxSampah.daftar.children.push(barisSampah);
    const hasilSampah = runGuest16(B16.collectRowsFromListScript('#kolom-ketik', '.balon-balasan'), fxSampah.doc);
    assert.deepStrictEqual(Array.from(hasilSampah.rows), ['Test test', 'Masuk, aman kok 😄', 'Test', 'Masuk, aman. Jam segini masih ngetes aja 😄'],
      'baris placeholder di dalam daftar harus dibuang, pesan asli tetap terkumpul');
    assert.strictEqual(hasilSampah.dropped.length, 1, 'satu baris sampah harus tercatat dibuang');
    assert.ok(/placeholder kolom ketik/.test(hasilSampah.dropped[0].alasan), 'alasan buang placeholder harus tercatat: ' + hasilSampah.dropped[0].alasan);
    // Balon satu pesan berparagraf ganda TIDAK dipecah (temuan
    // review 1.0.16: versi pertama mpPecahGrup memecah DIV > [P, P]
    // jadi dua baris sehingga panen hanya mengambil paragraf
    // terakhir); pembungkus grup per hari DIPECah satu tingkat.
    const fxPar = buatDocTataLetakAsli(false);
    const duaPar = fakeEl('DIV', '', [fakeEl('P', 'Paragraf satu.'), fakeEl('P', 'Paragraf dua.')]);
    duaPar.parentElement = fxPar.daftar; fxPar.daftar.children.push(duaPar);
    const grupHari = fakeEl('DIV', '', [
      fakeEl('DIV', '', [fakeEl('P', 'Pesan grup pertama.')]),
      fakeEl('DIV', '', [fakeEl('P', 'Pesan grup kedua.')])
    ]);
    grupHari.parentElement = fxPar.daftar; fxPar.daftar.children.push(grupHari);
    const hasilPar = runGuest16(B16.collectRowsFromListScript('#kolom-ketik', '.balon-balasan'), fxPar.doc);
    assert.deepStrictEqual(Array.from(hasilPar.rows).slice(-3), ['Paragraf satu.\nParagraf dua.', 'Pesan grup pertama.', 'Pesan grup kedua.'],
      'balon dua paragraf harus tetap satu baris utuh; pembungkus grup harus dipecah jadi dua baris pesan');
  }

  // 26d. PANEN UJUNG-KE-UJUNG pada tata letak asli dengan tanda
  // tangan BUTA (selector balasan kalibrasi tidak menemukan apa
  // pun — kasus lapangan 1.0.15): daftar ditemukan lewat
  // bisa-scroll + tingkat, snapshot + dump DOM tercatat, balasan
  // baru terpanen lewat waitReply.
  {
    const fx = buatDocTataLetakAsli(true);
    const wvFx = fakeWebview(async (w, script) => runGuest16(script, fx.doc));
    wvFx.getURL = () => 'https://muse.ai/';
    wvFx.getTitle = () => 'Obrolan Luna Maya';
    const calibFx = { input: '#kolom-ketik', send: '#s', reply: '.balon-balasan' };
    const snapFx = await Relay.snapshotRows(wvFx, calibFx);
    assert.ok(Array.isArray(snapFx.rows), 'snapshot tata letak asli harus berhasil walau tanda tangan buta');
    assert.deepStrictEqual(Array.from(snapFx.rows), ['Test test', 'Masuk, aman kok 😄', 'Test', 'Masuk, aman. Jam segini masih ngetes aja 😄'],
      'snapshot tata letak asli harus 4 pesan percakapan persis');
    assert.strictEqual(snapFx.meta.aktif, 'daftar pesan', 'kolektor aktif harus daftar pesan saat tanda tangan buta');
    assert.ok(snapFx.meta.domDump, 'snapshot harus membawa dump DOM (1.0.16)');
    assert.strictEqual(snapFx.meta.domDump.url, 'https://muse.ai/', 'dump DOM harus memuat URL webview');
    assert.strictEqual(snapFx.meta.domDump.title, 'Obrolan Luna Maya', 'dump DOM harus memuat judul webview');
    assert.ok(snapFx.meta.domDump.candidates.some((c) => c.terpilih && /daftar-pesan/.test(c.desc)), 'dump DOM harus mencatat daftar pesan sebagai wadah terpilih');
    assert.ok(snapFx.meta.domDump.rowsSample.length === 4, 'dump DOM harus memuat cuplikan baris yang diekstrak');
    const kirimFx = fakeEl('DIV', '', [fakeEl('P', 'Test')]);
    kirimFx.parentElement = fx.daftar; fx.daftar.children.push(kirimFx);
    const balasFx = fakeEl('DIV', '', [fakeEl('P', 'Masuk, aman. Coba lagi ya 😄')]);
    balasFx.parentElement = fx.daftar; fx.daftar.children.push(balasFx);
    const diagFx = {};
    const hasilFx = await Relay.waitReply(wvFx, calibFx, { baseline: 'Masuk, aman. Jam segini masih ngetes aja 😄', timeout: 8000, interval: 10, sentText: 'Test', beforeRows: snapFx.rows, diag: diagFx });
    assert.strictEqual(hasilFx, 'Masuk, aman. Coba lagi ya 😄', 'balasan baru pada tata letak asli harus terpanen (kasus lapangan 1.0.15)');
    assert.strictEqual(diagFx.via, 'beda-himpunan', 'panen tata letak asli harus lewat jalur beda-himpunan');
    assert.strictEqual(diagFx.collectorAktif, 'daftar pesan', 'diag harus mencatat kolektor aktif daftar pesan');
    assert.ok(diagFx.domDump && diagFx.domDump.url === 'https://muse.ai/', 'diag waitReply harus membawa dump DOM snapshot terakhir');
  }

  // 26e. Pengamat menempel di daftar pesan asli (bukan header /
  // sidebar seperti berkas lapangan 1.0.12: 0 sinyal).
  {
    const fx = buatDocTataLetakAsli(false);
    let moCb = null;
    class FakeMO { constructor(cb) { moCb = cb; } observe() {} disconnect() {} }
    const ctxObs = { document: fx.doc, window: {}, console, MutationObserver: FakeMO, setTimeout, clearTimeout };
    vm.createContext(ctxObs);
    const pasang = vm.runInContext(B16.installObserverScript('.balon-balasan', '#kolom-ketik'), ctxObs);
    assert.strictEqual(pasang.ok, true, 'pengamat harus terpasang pada tata letak asli');
    assert.ok(/daftar-pesan/.test(pasang.watched), 'pengamat harus mengawasi daftar pesan asli, bukan header/sidebar: ' + pasang.watched);
    assert.strictEqual(typeof moCb, 'function', 'MutationObserver pengamat harus benar-benar dibuat');
  }

  // 26f. Halaman daftar/home: kolom ketik chat baru ada, tapi
  // tidak ada percakapan terbuka — kolektor daftar WAJIB
  // mengembalikan null (bukan mengira sidebar itu percakapan).
  {
    const input = fakeEl('TEXTAREA', '');
    const composer = fakeEl('DIV', '', [input]);
    const utama = fakeEl('DIV', '', [composer]);
    const entri1 = fakeEl('A', 'Obrolan Buka obrolan dan obrolan selingan Telepon Undang Luna Maya 17 Nov, 13.03 Pesan asisten: Siap bre, nanti aja kala');
    const entri2 = fakeEl('A', 'Obrolan Rapat darurat 2 Des, 09.11 Pesan pengguna: halo');
    const sisi = fakeEl('DIV', '', [entri1, entri2]); sisi.className = 'sidebar';
    sisi.scrollHeight = 2000; sisi.clientHeight = 800;
    const body = fakeEl('BODY', '', [sisi, utama]);
    const doc = { body, querySelector(sel) { return sel === '#kolom-ketik' ? input : null; }, querySelectorAll() { return []; } };
    const hasil = runGuest16(B16.collectRowsFromListScript('#kolom-ketik', '.balon-balasan'), doc);
    assert.strictEqual(hasil, null, 'kolektor daftar di halaman daftar/home harus null — sidebar bukan percakapan terbuka');
  }

  // 26g. Kewajiban sumber dump DOM + label versi.
  assert.ok(relayJs.includes('scrollHeight'), 'turunan daftar 1.0.16 harus memakai bisa-scroll (scrollHeight) sebagai sinyal struktur');
  assert.ok(relayJs.includes('function mpBarisSampah('), 'relay.js harus punya higiene baris guest mpBarisSampah (1.0.16)');
  assert.ok(relayJs.includes('function mpPecahGrup('), 'relay.js harus punya pemecah grup pesan mpPecahGrup (1.0.16)');
  assert.ok(relayJs.includes('domDump'), 'snapshot/waitReply harus membawa dump DOM (1.0.16)');
  assert.ok(relayJs.includes('collectRowsFromListScript(calib.input, calib.reply)'), 'snapshotRows harus meneruskan selector balasan ke kolektor daftar (1.0.16)');
  assert.ok(appJs.includes('DUMP STRUKTUR DOM'), 'berkas diagnostik wajib memuat bagian dump struktur DOM (1.0.16)');
  assert.ok(appJs.includes('Wadah kandidat daftar pesan'), 'bagian dump wajib memuat wadah kandidat daftar pesan');
  assert.ok(appJs.includes('Baris yang dibuang kolektor'), 'bagian dump wajib memuat baris yang dibuang kolektor + alasannya');
  assert.ok(appJs.includes('URL webview: '), 'bagian dump wajib memuat URL webview');
  assert.ok(!relayJs.includes('Relay.ensureFingerprintConversation'), 'gerbang sidik jari 1.0.14 tetap DIBUANG — 1.0.16 tidak mengembalikannya ke jalur antar');

  /* ---------- 28. (1.0.20) Panen jalur B — pratinjau daftar obrolan ---------- */
  // PERINTAH PEMILIK (2026-12-04 13:31-13:32): "ya gas" untuk
  // arah baru + "cari tau kenapa balasan mereka gak pernah ada
  // di grup — realtime kuncinya". Jawaban dari bukti (berkas
  // Manohara 1.0.16 01:59 + Luna 1.0.17 02:29 + RISET-PEMBACA-
  // 1.0.17.md): panen 1.0.16 hanya membaca DAFTAR PESAN di dalam
  // percakapan terbuka; jendela yang parkir di halaman daftar
  // tidak memuat balon satuan sama sekali, jadi tidak pernah ada
  // kandidat — padahal PRATINJAU daftar obrolannya hidup dan
  // berubah ("Pesan asisten: ..." berganti antar snapshot,
  // pengamat ratusan sinyal). 1.0.20 = basis 1.0.16 PERSIS
  // (relay/app dipulihkan byte-for-byte dari app.asar zip
  // 1.0.16; mekanisme klik-nama 1.0.18/1.0.19 + penjaga "tidak
  // terbuka -> tidak diantar" DIBUANG seluruhnya) + jalur B:
  // bila snapshot sebelum kirim membuktikan tidak ada daftar
  // pesan sejati (kolektor aktif 'pindai-luas'), waitReply ikut
  // menilai segmen pratinjau dari snapshot yang sama — entri
  // dicocokkan dari teks pesan yang barusan dikirim, BUKAN nama
  // anggota. Jalur A (kasus Luna) tidak berubah perilakunya.
  {
    // -- bahan pratinjau: pola berkas lapangan (entri TANPA nama
    // anggota di teksnya — kasus Ariel: nama tidak ada di
    // daftar obrolannya sendiri) --
    const rowSamping = 'Ruang Riset Video AI Prompt Character Sheet Nano Banana';
    const untaiSebelum = 'Obrolan Buka obrolan dan obrolan selingan Percakapan Relay 3 Des, 21.02 Pesan pengguna: test Pesan asisten: Siap, aku di sini. Pesan pengguna: Test Pesan asisten: Oke, aman.';
    const untaiSesudahKirim = 'Obrolan Buka obrolan dan obrolan selingan Percakapan Relay 3 Des, 21.02 Pesan pengguna: test Pesan asisten: Siap, aku di sini. Pesan pengguna: Test Pesan asisten: Oke, aman. Pesan pengguna: Hai, tolong cek stok warna merah ya';
    const untaiAdaBalasan = untaiSesudahKirim + ' Pesan asisten: Siap Bos, stok merah ada 12, aman.';
    const rowsSebelum = [rowSamping, untaiSebelum, 'Kirim pesan'];
    const rowsSesudahKirim = [rowSamping, untaiSesudahKirim, 'Kirim pesan'];
    const rowsAdaBalasan = [rowSamping, untaiAdaBalasan, 'Kirim pesan'];
    const TEKS_KIRIM_B = 'Hai, tolong cek stok warna merah ya';

    // 28a-1. Parser segmen murni: untai pratinjau terpecah jadi
    // segmen pengguna/asisten berurutan.
    const segsSebelum = Relay.previewSegmentsFromRows(rowsSebelum);
    assert.strictEqual(segsSebelum.length, 4, 'parser harus menemukan 4 segmen di untai baseline');
    assert.strictEqual(segsSebelum.map((s) => s.role).join(','), 'pengguna,asisten,pengguna,asisten', 'urutan segmen harus bergantian pengguna/asisten');
    assert.strictEqual(segsSebelum[3].text, 'Oke, aman.', 'segmen asisten terakhir baseline harus terbaca utuh');

    // 28a-2. Kandidat jalur B: pencocokan entri dari TEKS
    // TERKIRIM (bukan nama — tidak ada nama anggota di untai
    // ini), balasan = segmen asisten pertama sesudah segmen
    // terkirim yang baru, dan segmen itu harus BARU.
    const candB = Relay.previewReplyCandidate(segsSebelum, Relay.previewSegmentsFromRows(rowsAdaBalasan), TEKS_KIRIM_B);
    assert.ok(candB, 'kandidat pratinjau harus ketemu dari teks terkirim walau nama anggota absen');
    assert.strictEqual(candB.text, 'Siap Bos, stok merah ada 12, aman.', 'teks balasan pratinjau harus terekstrak persis');
    assert.strictEqual(candB.kepotong, false, 'balasan pendek tidak boleh ditandai kepotong');
    // Belum ada balasan (untai baru sampai segmen terkirim) -> null.
    assert.strictEqual(Relay.previewReplyCandidate(segsSebelum, Relay.previewSegmentsFromRows(rowsSesudahKirim), TEKS_KIRIM_B), null,
      'segmen terkirim tanpa segmen asisten baru sesudahnya = belum ada balasan');
    // Balasan lama yang teksnya sama persis TIDAK tertelan:
    // segmen asisten baseline tidak pernah jadi kandidat.
    assert.strictEqual(Relay.previewReplyCandidate(segsSebelum, segsSebelum, TEKS_KIRIM_B), null,
      'pratinjau yang tidak berubah sama sekali tidak boleh menghasilkan kandidat');

    // 28a-3. Ujung-ke-ujung waitReply jalur B: webview state
    // daftar (tanda tangan gagal, daftar pesan null, pindai-luas
    // mengembalikan gumpalan daftar) — pratinjau berubah di
    // tengah polling, balasan terpanen lewat jalur B.
    const wvB = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return null;
      if (script.includes('/*mp-wide*/')) return { rows: w._rows, wadah: 'DIV.relative.flex.h-full.overflow-hidden (3 anak)' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    wvB._rows = rowsSesudahKirim;
    setTimeout(() => { wvB._rows = rowsAdaBalasan; }, 60);
    const diagB = {};
    const hasilB = await Relay.waitReply(wvB, CALIB, { baseline: '', timeout: 7000, interval: 10, sentText: TEKS_KIRIM_B, beforeRows: rowsSebelum, beforeMeta: { aktif: 'pindai-luas' }, diag: diagB, skipObserver: true });
    assert.strictEqual(hasilB, 'Siap Bos, stok merah ada 12, aman.', 'waitReply jalur B harus memanen balasan dari pratinjau daftar obrolan');
    assert.strictEqual(diagB.via, 'pratinjau', 'diag harus mencatat via pratinjau');
    assert.ok(/terpanen dari pratinjau/.test(diagB.jalurB), 'diag jalur B harus mencatat panen pratinjau: ' + diagB.jalurB);
    assert.strictEqual(diagB.pratinjauBaseline, 'Oke, aman.', 'diag harus memuat segmen asisten baseline pratinjau');
    assert.strictEqual(diagB.pratinjauTerakhir, 'Siap Bos, stok merah ada 12, aman.', 'diag harus memuat segmen asisten terakhir pratinjau');

    // 28b. Kasus Luna: snapshot membuktikan daftar pesan sejati
    // ADA (beforeMeta aktif 'daftar pesan') -> jalur B TIDAK
    // berjalan sama sekali; panen berjalan persis jalur A
    // 1.0.16 (beda-himpunan atas baris daftar pesan).
    const wvLunaB = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return { rows: w._rows, listDesc: 'DIV.daftar (3 anak)', cara: 'daftar diturunkan dari kolom ketik kalibrasi' };
      if (script.includes('/*mp-wide*/')) return { rows: [], wadah: '' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const beforeLunaB = ['Pian halo luna', 'Halo! Ada apa?'];
    wvLunaB._rows = beforeLunaB.concat(['Halo juga, aman.']);
    const diagLunaB = {};
    const hasilLunaB = await Relay.waitReply(wvLunaB, CALIB, { baseline: 'Halo! Ada apa?', timeout: 7000, interval: 10, sentText: 'halo luna', beforeRows: beforeLunaB, beforeMeta: { aktif: 'daftar pesan' }, diag: diagLunaB, skipObserver: true });
    assert.strictEqual(hasilLunaB, 'Halo juga, aman.', 'kasus Luna harus tetap terpanen lewat jalur A');
    assert.strictEqual(diagLunaB.via, 'beda-himpunan', 'kasus Luna wajib via beda-himpunan (jalur A), bukan pratinjau');
    assert.strictEqual(diagLunaB.jalurB, 'tidak aktif', 'jalur B TIDAK boleh aktif bila daftar pesan sejati ada');

    // 28c. Pratinjau diam sampai batas ronde -> timeout jujur
    // (null) dan diag membawa baseline + pratinjau terakhir
    // untuk berkas diagnostik.
    const wvDiam = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return null;
      if (script.includes('/*mp-wide*/')) return { rows: rowsSesudahKirim, wadah: 'DIV.relative.flex.h-full.overflow-hidden (3 anak)' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const diagDiam = {};
    const hasilDiam = await Relay.waitReply(wvDiam, CALIB, { baseline: '', timeout: 400, interval: 10, sentText: TEKS_KIRIM_B, beforeRows: rowsSebelum, beforeMeta: { aktif: 'pindai-luas' }, diag: diagDiam, skipObserver: true });
    assert.strictEqual(hasilDiam, null, 'pratinjau yang tidak pernah berubah harus timeout jujur (null)');
    assert.ok(/^aktif/.test(diagDiam.jalurB), 'diag timeout jalur B harus mencatat jalur B sempat aktif: ' + diagDiam.jalurB);
    assert.strictEqual(diagDiam.pratinjauBaseline, 'Oke, aman.', 'berkas timeout jalur B wajib memuat pratinjau baseline');
    assert.strictEqual(diagDiam.pratinjauTerakhir, 'Oke, aman.', 'berkas timeout jalur B wajib memuat pratinjau terakhir (diam = sama dengan baseline)');

    // 28c-2. Kewajiban sumber app.js jalur B: beforeMeta dibawa
    // ke waitReply ronde utama, catatan kepotong terpasang, dan
    // berkas diagnostik memuat baris jalur B + pratinjau.
    assert.ok(appJs.includes('beforeMeta: lane.beforeMeta'), 'app.js wajib meneruskan beforeMeta lane ke waitReply (pemicu jalur B)');
    assert.ok(appJs.includes('pratinjauKepotong'), 'app.js wajib membaca flag kepotong dari diag jalur');
    assert.ok(appJs.includes('(pratinjau kepotong'), 'catatan jujur "(pratinjau kepotong ...)" wajib terpasang di app.js');
    assert.ok(appJs.includes('Panen jalur B (pratinjau daftar obrolan, 1.0.20): '), 'berkas diagnostik wajib memuat baris status jalur B');
    assert.ok(appJs.includes('Pratinjau baseline (segmen asisten terakhir sebelum kirim): '), 'berkas diagnostik wajib memuat pratinjau baseline');
    assert.ok(appJs.includes('Pratinjau terakhir (segmen asisten terakhir pada polling penutup): '), 'berkas diagnostik wajib memuat pratinjau terakhir');

    // 28d. Token mekanisme 1.0.18/1.0.19 WAJIB absen dari
    // sumber (klik-nama + penjaga tidak-diantar dibuang
    // seluruhnya), token 1.0.17 tetap absen, dan jalur antar
    // kembali tanpa penjaga: tidak ada lagi rumusan "pesan
    // tidak diantar" di app.js.
    assert.ok(!relayJs.includes('klikBukaPercakapan'), 'mekanisme klik 1.0.18/1.0.19 WAJIB sudah dibuang dari relay.js');
    assert.ok(!relayJs.includes('clickConversationByNameScript'), 'skrip klik DOM 1.0.18 WAJIB sudah dibuang dari relay.js');
    assert.ok(!relayJs.includes('/*mp-kliknama*/'), 'penanda /*mp-kliknama*/ WAJIB sudah dibuang dari relay.js');
    assert.ok(!relayJs.includes('conversationEntryRectScript'), 'skrip koordinat 1.0.19 WAJIB sudah dibuang dari relay.js');
    assert.ok(!relayJs.includes('/*mp-klikrect*/'), 'penanda /*mp-klikrect*/ WAJIB sudah dibuang dari relay.js');
    assert.ok(!relayJs.includes('keadaanDaftarSnapshot'), 'penilai keadaan 1.0.18 WAJIB sudah dibuang dari relay.js');
    assert.ok(!relayJs.includes('pulihkanKeadaan'), 'Tahap A 1.0.17 tetap DIBUANG dari relay.js');
    assert.ok(!relayJs.includes('panelStrict'), 'panel-ketat 1.0.17 tetap DIBUANG dari relay.js');
    assert.ok(!relayJs.includes('/*mp-page*/') && !relayJs.includes('/*mp-preview*/'), 'probe keadaan + pemicu pratinjau 1.0.17 tetap DIBUANG');
    assert.ok(!appJs.includes('Relay.klikBukaPercakapan('), 'app.js tidak boleh lagi memanggil mekanisme klik daftar');
    assert.ok(!appJs.includes('percakapan tidak terbuka, pesan tidak diantar'), 'penjaga "tidak terbuka -> tidak diantar" 1.0.18/1.0.19 WAJIB sudah dibuang dari app.js');
    assert.ok(relayJs.includes('previewReplyCandidate'), 'relay.js harus punya penilai pratinjau jalur B (1.0.20)');
    assert.ok(relayJs.includes('/*mp-wide*/'), 'kolektor pindai-luas 1.0.16 tetap utuh (sumber baris jalur B)');
  }

  // 28e. Kewajiban sumber UI (dua perbaikan 1.0.17 yang
  // DIPERTAHANKAN atas perintah pemilik): feed grup bisa
  // di-scroll (min-height: 0 di rantai flex .view +
  // #grup-feed) dan titik status bisa HIJAU. Bagian titik
  // DIPERBARUI 1.0.28: warna titik tidak lagi dari uji diri
  // + cincin nofp (terbukti basi di lapangan — titik Ariel
  // merah padahal akunnya hidup), melainkan dari keadaan
  // HIDUP webview lewat titikStatusDariSinyal (uji lengkap:
  // titik.test.js). Kelas CSS .akun-dot.nofp warisan tetap
  // ada di styles.css tapi tidak lagi dipakai akunDotHtml.
  assert.ok(cssSrc.includes('.view { flex: 1; min-height: 0;'), 'styles.css: .view wajib min-height: 0 supaya rantai flex bisa menyusut (feed bisa di-scroll)');
  assert.ok(cssSrc.includes('#grup-feed { flex: 1; min-height: 0;'), 'styles.css: #grup-feed wajib min-height: 0 (feed grup bisa di-scroll)');
  assert.ok(cssSrc.includes('.akun-dot.nofp'), 'styles.css harus punya penanda cincin .akun-dot.nofp untuk sidik jari yang belum ada');
  assert.ok(appJs.includes('titikStatusDariSinyal'), 'akunDotHtml sejak 1.0.28 memakai titikStatusDariSinyal (keadaan hidup webview), bukan penanda nofp');

  /* ---------- 29. (1.0.21) Panel jendela agen — kelima webview tampil terus ---------- */
  // PERINTAH PEMILIK (2026-12-04 14:24): "Gas — bangun versi
  // jendela tampil", dengan rumusan pemilik sendiri: "tampilan
  // tetep kaya kita, hanya ditambah 5 jendela agent" — meniru
  // aplikasi rujukan yang dilihat pemilik (grup + semua jendela
  // agen terlihat berdampingan, tidak ada yang disembunyikan).
  // SATU-SATUNYA perubahan 1.0.21 = jendela/tata letak: parkir
  // tak terlihat 1.0.11 (opacity 0 menutupi seluruh layar di
  // belakang tampilan lain) diganti panel tetap 330px di kanan
  // area utama; #webview-stack yang sama berubah jadi kolom
  // ubin saat terparkir. Relay (antar 1.0.16 + jalur A + jalur
  // B 1.0.20), kalibrasi, dan format data TIDAK berubah.
  {
    const iParkir = cssSrc.indexOf('#view-akun.hidden {');
    const parkirAkun = cssSrc.slice(iParkir, cssSrc.indexOf('}', iParkir));
    assert.ok(iParkir >= 0 && parkirAkun.length > 0, 'aturan panel #view-akun.hidden harus ada');
    assert.ok(!/opacity:\s*0/.test(parkirAkun), 'panel 1.0.21 TIDAK BOLEH opacity 0 — jendela agen harus TERLIHAT, bukan cuma tergambar');
    assert.ok(!/display:\s*none/.test(parkirAkun), 'panel 1.0.21 TIDAK BOLEH display:none (membekukan guest, pelajaran 1.0.11)');
    assert.ok(!/visibility:\s*hidden/.test(parkirAkun), 'panel 1.0.21 TIDAK BOLEH visibility:hidden');
    // CATATAN REVISI TERBUKA (1.0.24): lebar panel bukan lagi
    // angka mati — pemilik mengaturnya sendiri lewat pembatas
    // geser, lebar hidup di var(--panel-w, 330px) dengan 330px
    // sebagai bawaan lebar semula. Assert ini mengikuti bentuk
    // barunya; geometri + persistensinya dinilai KETAT di
    // test/panel.test.js.
    assert.ok(/flex:\s*0 0 var\(--panel-w, 330px\)/.test(parkirAkun), 'panel harus berlebar nyata di sisi kanan area utama lewat var(--panel-w, 330px) (330px di 1.0.21; 520px di 1.0.22; variabel yang bisa digeser pemilik di 1.0.24)');
    assert.ok(/opacity:\s*1/.test(parkirAkun), 'panel harus opacity 1 (terlihat penuh)');

    const iUbin = cssSrc.indexOf('#view-akun.hidden #webview-stack webview {');
    const ubinWv = cssSrc.slice(iUbin, cssSrc.indexOf('}', iUbin));
    assert.ok(iUbin >= 0 && ubinWv.length > 0, 'aturan ubin webview panel harus ada');
    assert.ok(/position:\s*relative/.test(ubinWv), 'ubin webview harus berposisi relatif — di dalam alur tata letak, berukuran nyata, BUKAN absolut bertumpuk');
    assert.ok(/opacity:\s*1/.test(ubinWv), 'ubin webview harus opacity 1 (terlihat)');
    assert.ok(/flex:\s*1/.test(ubinWv), 'ubin webview harus berbagi tinggi panel secara rata (flex: 1 ...) — tiap ubin berdimensi nyata, bukan nol');
    assert.ok(!/display:\s*none/.test(ubinWv) && !/visibility:\s*hidden/.test(ubinWv), 'ubin webview tidak boleh disembunyikan dengan cara apa pun');

    // Pemasangan: ensureWebview tetap menaruh webview di
    // #webview-stack yang sama di dalam #view-akun (yang kini
    // selalu tampil) — tidak ada wadah kedua, tidak ada pindah
    // DOM saat ganti tampilan; yang ditambah hanya label nama
    // ubin, dipasang tepat sebelum webview-nya.
    assert.ok(appJs.includes("label.className = 'wv-label'"), 'ensureWebview harus membuat label ubin wv-label (1.0.21)');
    assert.ok(appJs.includes("$('#webview-stack').appendChild(label)"), 'label ubin harus dipasang ke #webview-stack');
    assert.ok(appJs.includes("$('#webview-stack').appendChild(wv)"), 'webview tetap dipasang ke #webview-stack yang sama seperti 1.0.20');
    assert.ok(appJs.indexOf("$('#webview-stack').appendChild(label)") < appJs.indexOf("$('#webview-stack').appendChild(wv)"), 'label ubin harus dipasang tepat sebelum webview-nya');
    assert.ok(cssSrc.includes('#view-akun.hidden .wv-label'), 'label ubin hanya tampil saat panel terparkir (ruang penuh tetap bersih)');
    assert.ok(htmlSrc.includes('id="webview-stack"'), 'index.html: #webview-stack tetap di dalam #view-akun — struktur pemasangan tidak berubah');

    // Relay TIDAK disentuh fitur tampilan ini sama sekali.
    assert.ok(!relayJs.includes('wv-label'), 'relay.js tidak boleh memuat token tampilan wv-label — perubahan 1.0.21 murni app.js + styles.css');
  }

  /* ---------- 30. (1.0.22) Jalur B menonton pratinjau berubah + panel lebar interaktif ---------- */
  // PERINTAH PEMILIK (2026-12-04 15:19): "Gas perbaiki, tab di
  // samping grup juga diperbaiki biar lebih keliatan isi chatnya,
  // sama bisa diklik dan balas di tab browser samping grup" +
  // "tab ruangnya dilebarin ke kiri dikit biar gak kecil banget".
  // Bukti yang diperbaiki: berkas lapangan Luna 1.0.21
  // (panen-gagal-luna-maya-2026-12-04T07-58-23.txt) — pratinjau
  // entri relay BEKU di 3 Des, jalur B tercatat "tidak aktif"
  // (akarnya: jalur diskusi app.js tidak meneruskan beforeMeta),
  // nol segmen asisten di baseline maupun penutup, watchdog
  // memutus tepat di 90000 ms (18 sinyal / 32 polling). 1.0.22
  // menyentuh HANYA jalur B + panel: (a) penilai pratinjau
  // berpicu PERUBAHAN segmen pengguna (kemunculan baru ATAU
  // segmen asisten pengikutnya berganti), (b) diag mencatat
  // gerak pratinjau (teks baseline/terakhir + vonis berubah/
  // beku), (c) baca snapshot jalur B berbatas lembut, (d) jalur
  // diskusi meneruskan beforeMeta, (e) panel 520px + ubin
  // tinggi baca 240px + interaktif penuh. Antar + jalur A +
  // kalibrasi + format data TIDAK berubah.
  {
    // -- bahan: pola berkas Luna — baseline pratinjau TANPA
    // segmen asisten sama sekali, segmen penggunanya pesan lama.
    const rowBeku = 'Obrolan Buka obrolan dan obrolan selingan Luna Maya 3 Des, 22.37 Pesan pengguna: https://github.com/artemnovitckii/claude-animation-skills.git';
    const TEKS_DISKUSI = 'Ronde diskusi grup tolong tanggapi ya';
    const rowBergerak = rowBeku + ' Pesan pengguna: ' + TEKS_DISKUSI;
    const rowAdaBalasanB = rowBergerak + ' Pesan asisten: Siap, kutanggapi sekarang.';
    const rowsBeku = [rowBeku, 'Kirim pesan'];

    // 30a-1. Penilai murni: baseline tanpa segmen asisten tetap
    // bisa memanen — pemicunya kemunculan BARU segmen pengguna
    // yang memuat teks terkirim, bukan isi baseline.
    const segsBeku = Relay.previewSegmentsFromRows(rowsBeku);
    assert.strictEqual(segsBeku.filter((s) => s.role === 'asisten').length, 0, 'bahan uji 30a harus tanpa segmen asisten di baseline (pola berkas Luna)');
    const candB22 = Relay.previewReplyCandidate(segsBeku, Relay.previewSegmentsFromRows([rowAdaBalasanB, 'Kirim pesan']), TEKS_DISKUSI);
    assert.ok(candB22, 'kandidat harus ketemu walau baseline pratinjau tidak memuat segmen asisten apa pun');
    assert.strictEqual(candB22.text, 'Siap, kutanggapi sekarang.', 'balasan sesudah segmen pengguna yang baru muncul harus terekstrak persis');
    assert.strictEqual(Relay.previewReplyCandidate(segsBeku, Relay.previewSegmentsFromRows([rowBergerak, 'Kirim pesan']), TEKS_DISKUSI), null,
      'segmen pengguna baru tanpa segmen asisten sesudahnya = belum ada balasan');

    // 30a-2. Ujung-ke-ujung waitReply: jalur B bersenjata dari
    // beforeMeta pindai-luas dengan baseline pratinjau tanpa
    // segmen asisten; pratinjau bergerak di tengah polling.
    const wvB22 = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return null;
      if (script.includes('/*mp-wide*/')) return { rows: w._rows, wadah: 'DIV.relative.flex.h-full.overflow-hidden (3 anak)' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    wvB22._rows = [rowBergerak, 'Kirim pesan'];
    setTimeout(() => { wvB22._rows = [rowAdaBalasanB, 'Kirim pesan']; }, 60);
    const diagB22 = {};
    const hasilB22 = await Relay.waitReply(wvB22, CALIB, { baseline: '', timeout: 7000, interval: 10, sentText: TEKS_DISKUSI, beforeRows: rowsBeku, beforeMeta: { aktif: 'pindai-luas' }, diag: diagB22, skipObserver: true });
    assert.strictEqual(hasilB22, 'Siap, kutanggapi sekarang.', 'waitReply jalur B harus memanen dari baseline pratinjau tanpa segmen asisten');
    assert.strictEqual(diagB22.via, 'pratinjau', 'diag harus mencatat via pratinjau');
    assert.strictEqual(diagB22.pratinjauBaseline, '', 'diag harus jujur: baseline pratinjau memang tanpa segmen asisten');
    assert.strictEqual(diagB22.pratinjauBerubah, true, 'diag harus mencatat pratinjau berubah selama polling');

    // 30b. Pemicu bentuk kedua: entri yang sama dipakai lagi —
    // jumlah kemunculan segmen pengguna cocok TIDAK bertambah
    // (teks terkirim sama dengan ronde sebelumnya), tapi segmen
    // asisten yang mengikutinya BERGANTI.
    const segsEntriLama = Relay.previewSegmentsFromRows(['Obrolan Relay 3 Des, 21.02 Pesan pengguna: Cek stok ya Pesan asisten: Stok lama, habis.']);
    const candGanti = Relay.previewReplyCandidate(segsEntriLama, Relay.previewSegmentsFromRows(['Obrolan Relay 3 Des, 21.02 Pesan pengguna: Cek stok ya Pesan asisten: Stok baru, ada 5.']), 'Cek stok ya');
    assert.ok(candGanti, 'segmen asisten pengikut yang berganti harus jadi pemicu walau kemunculan segmen pengguna tidak bertambah');
    assert.strictEqual(candGanti.text, 'Stok baru, ada 5.', 'kandidat = segmen asisten pengikut yang baru');
    assert.strictEqual(Relay.previewReplyCandidate(segsEntriLama, segsEntriLama, 'Cek stok ya'), null,
      'segmen pengikut yang tidak berubah = tidak ada balasan baru (entri lama tidak tertelan)');

    // 30c-1. Pratinjau BEKU sampai batas ronde -> timeout jujur
    // + diag membuktikan kebekuannya: berubah=false, teks
    // baseline == teks terakhir, vonis penutup menyebut TIDAK
    // berubah, sinyal pengamat tercatat.
    const wvBeku = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return null;
      if (script.includes('/*mp-wide*/')) return { rows: rowsBeku, wadah: 'DIV.relative.flex.h-full.overflow-hidden (3 anak)' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const diagBeku = {};
    const hasilBeku = await Relay.waitReply(wvBeku, CALIB, { baseline: '', timeout: 500, interval: 10, sentText: TEKS_DISKUSI, beforeRows: rowsBeku, beforeMeta: { aktif: 'pindai-luas' }, diag: diagBeku, skipObserver: true });
    assert.strictEqual(hasilBeku, null, 'pratinjau beku harus timeout jujur (null)');
    assert.strictEqual(diagBeku.pratinjauBerubah, false, 'diag pratinjau beku: berubah harus false');
    assert.ok(diagBeku.pratinjauBaselineTeks.includes('Pesan pengguna:'), 'diag harus memuat teks pratinjau baseline');
    assert.strictEqual(diagBeku.pratinjauTerakhirTeks, diagBeku.pratinjauBaselineTeks, 'pratinjau beku: teks terakhir harus sama persis dengan baseline');
    assert.ok(/TIDAK berubah/.test(diagBeku.jalurB), 'vonis penutup jalur B harus menyebut pratinjau TIDAK berubah (beku): ' + diagBeku.jalurB);
    assert.strictEqual(typeof diagBeku.signals, 'number', 'diag harus mencatat jumlah sinyal pengamat');

    // 30c-2. Pratinjau BERGERAK tapi balasan tidak terbentuk
    // (segmen pengguna pemicu muncul, segmen asisten tidak) ->
    // vonis penutup membedakannya dari beku.
    const wvGerak = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return null;
      if (script.includes('/*mp-wide*/')) return { rows: w._rows, wadah: 'DIV.relative.flex.h-full.overflow-hidden (3 anak)' };
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    wvGerak._rows = rowsBeku;
    setTimeout(() => { wvGerak._rows = [rowBergerak, 'Kirim pesan']; }, 60);
    const diagGerak = {};
    const hasilGerak = await Relay.waitReply(wvGerak, CALIB, { baseline: '', timeout: 600, interval: 10, sentText: TEKS_DISKUSI, beforeRows: rowsBeku, beforeMeta: { aktif: 'pindai-luas' }, diag: diagGerak, skipObserver: true });
    assert.strictEqual(hasilGerak, null, 'pratinjau bergerak tanpa segmen balasan tetap timeout (null)');
    assert.strictEqual(diagGerak.pratinjauBerubah, true, 'diag harus mencatat pratinjau berubah');
    assert.ok(/BERUBAH/.test(diagGerak.jalurB) && !/TIDAK berubah/.test(diagGerak.jalurB), 'vonis penutup harus membedakan bergerak dari beku: ' + diagGerak.jalurB);

    // 30d. Baca snapshot DIGANTUNG guest (skrip pindai-luas
    // tidak pernah kembali): batas baca lembut jalur B memotong
    // per siklus — ronde tetap berakhir di batasnya dengan
    // hitungan baca-timeout tercatat, bukan satu panggilan
    // menelan seluruh ronde dalam senyap.
    const wvGantung = fakeWebview(async (w, script) => {
      if (script.includes('/*mp-rows*/')) return { rows: [], sigTotal: 0, sigArea: 0, areaDesc: '', sigDesc: '', listDesc: '' };
      if (script.includes('/*mp-list*/')) return null;
      if (script.includes('/*mp-wide*/')) return new Promise(() => { /* guest menggantung: tidak pernah kembali */ });
      if (script.includes('/*mp-harvest*/')) return { text: '', via: 'none', lastRead: '', fresh: false, nodeKey: '', anchorText: '' };
      return '';
    });
    const diagGantung = {};
    const t0Gantung = Date.now();
    const hasilGantung = await Relay.waitReply(wvGantung, CALIB, { baseline: '', timeout: 9000, interval: 10, sentText: TEKS_DISKUSI, beforeRows: rowsBeku, beforeMeta: { aktif: 'pindai-luas' }, diag: diagGantung, skipObserver: true });
    assert.strictEqual(hasilGantung, null, 'guest menggantung harus berakhir null pada batas ronde');
    assert.ok(diagGantung.pratinjauBacaTimeout >= 1, 'diag harus menghitung baca snapshot yang kelewat batas lembut: ' + diagGantung.pratinjauBacaTimeout);
    assert.ok(Date.now() - t0Gantung < 15000, 'ronde tidak boleh molor jauh melewati batasnya gara-gara satu panggilan menggantung');

    // 30e. Kewajiban sumber 1.0.22: jalur diskusi meneruskan
    // beforeMeta (akar "tidak aktif" berkas Luna), berkas
    // diagnostik memuat baris gerak pratinjau, relay mengekspor
    // penanda tangan pratinjau.
    assert.ok(appJs.includes('beforeMeta: snapDiskusi.meta, diag: diagDiskusi'), 'jalur diskusi app.js wajib meneruskan beforeMeta snapshot diskusi ke waitReply (akar jalur B "tidak aktif" di berkas Luna 1.0.21)');
    assert.ok(appJs.includes('Pratinjau berubah selama polling: '), 'berkas diagnostik wajib memuat baris vonis berubah/beku pratinjau');
    assert.ok(appJs.includes('Teks pratinjau baseline: '), 'berkas diagnostik wajib memuat teks pratinjau baseline');
    assert.ok(appJs.includes('Teks pratinjau terakhir: '), 'berkas diagnostik wajib memuat teks pratinjau terakhir');
    assert.ok(relayJs.includes('previewRowsSignature'), 'relay.js harus punya penanda tangan teks pratinjau (1.0.22)');
    assert.ok(relayJs.includes('raceBaca'), 'relay.js harus punya batas baca lembut jalur B (1.0.22)');

    // 30f. Panel: ubin bertinggi baca nyata (basis + min-height
    // 240px, tumpukan bisa di-scroll), dan interaktif penuh —
    // TIDAK ada pointer-events: none di panel maupun ubin, label
    // tetap baris alur (bukan lapisan melayang di atas webview).
    // CATATAN REVISI TERBUKA (1.0.24): dua assert LEBAR di bawah
    // ini ditulis ulang lagi — sesudah pelebaran mati 520px
    // (1.0.22) dan revert mati 330px (1.0.23, GAGAL lapangan),
    // perintah pemilik kini: lebar diatur SENDIRI dari dalam
    // aplikasi lewat pembatas geser. Bentuk yang sah kini
    // flex: 0 0 var(--panel-w, 330px) — bawaan 330px = lebar
    // semula; geometri geser + persistensinya dinilai KETAT di
    // test/panel.test.js. Assert ubin + interaktivitas di bawah
    // TIDAK berubah dari 1.0.22.
    const iPanel22 = cssSrc.indexOf('#view-akun.hidden {');
    const panel22 = cssSrc.slice(iPanel22, cssSrc.indexOf('}', iPanel22));
    assert.ok(/flex:\s*0 0 var\(--panel-w, 330px\)/.test(panel22), 'panel harus flex: 0 0 var(--panel-w, 330px) (lebar variabel yang digeser pemilik, bawaan 330px)');
    assert.ok(!/520px/.test(panel22), 'lebar mati 520px 1.0.22 harus sudah dicabut dari blok panel');
    assert.ok(/pointer-events:\s*auto/.test(panel22), 'panel harus pointer-events: auto — pemilik bisa klik ke dalam ubin');
    assert.ok(!/pointer-events:\s*none/.test(panel22), 'panel TIDAK BOLEH pointer-events: none (di 1.0.21 itulah yang membuat ubin tidak bisa diklik)');
    const iTumpuk22 = cssSrc.indexOf('#view-akun.hidden #webview-stack {');
    const tumpuk22 = cssSrc.slice(iTumpuk22, cssSrc.indexOf('}', iTumpuk22));
    assert.ok(/overflow-y:\s*auto/.test(tumpuk22), 'tumpukan ubin harus bisa di-scroll vertikal supaya semua ubin bertinggi baca nyata bisa dijangkau');
    const iUbin22 = cssSrc.indexOf('#view-akun.hidden #webview-stack webview {');
    const ubin22 = cssSrc.slice(iUbin22, cssSrc.indexOf('}', iUbin22));
    assert.ok(/flex:\s*1 0 240px/.test(ubin22), 'ubin harus flex: 1 0 240px (tinggi baca nyata, bukan sisa tinggi panel dibagi lima)');
    assert.ok(/min-height:\s*240px/.test(ubin22), 'ubin harus min-height: 240px');
    assert.ok(/pointer-events:\s*auto/.test(ubin22), 'ubin webview harus pointer-events: auto — klik/ketik/kirim langsung di ubin');
    assert.ok(!/pointer-events:\s*none/.test(ubin22), 'ubin TIDAK BOLEH pointer-events: none');
    const iLabel22 = cssSrc.indexOf('#view-akun.hidden .wv-label {');
    const label22 = cssSrc.slice(iLabel22, cssSrc.indexOf('}', iLabel22));
    assert.ok(!/position:\s*absolute/.test(label22) && !/position:\s*fixed/.test(label22), 'label ubin harus tetap baris alur biasa — BUKAN lapisan melayang yang menutupi isi chat/kolom ketik webview');
    assert.ok(/pointer-events:\s*none/.test(label22), 'label ubin pointer-events: none (tidak pernah menghalangi klik)');
  }

  console.log('TES 1.0.22 LOLOS: dua pekerjaan perintah pemilik — (1) JALUR B DIPERBAIKI dari berkas Luna 1.0.21 (07-58-23): penilai pratinjau berpicu PERUBAHAN segmen pengguna (30a: kemunculan baru — baseline tanpa segmen asisten sama sekali tetap memanen, pola persis pratinjau beku Luna; 30b: segmen asisten pengikut yang BERGANTI pada entri yang sama — kemunculan tidak bertambah tetap terpicu, pengikut tak berubah tetap tertolak); jalur diskusi app.js kini meneruskan beforeMeta (30e — akar tercatatnya jalur B "tidak aktif" di berkas Luna); diag jalur B mencatat GERAK pratinjau (30c: teks baseline/terakhir + vonis berubah/beku + sinyal — pratinjau beku terbukti beku, pratinjau bergerak terbukti bergerak, keduanya timeout jujur null); baca snapshot jalur B berbatas lembut raceBaca (30d: guest yang menggantung memotong per siklus dan tercatat di pratinjauBacaTimeout, watchdog keras tetap batas mutlak). (2) PANEL DIPERLEBAR + INTERAKTIF (30f): 330px -> 520px, ubin flex 1 0 240px + min-height 240px dengan tumpukan bisa di-scroll (tinggi baca nyata, bukan sisa panel dibagi lima), panel + ubin pointer-events: auto (klik/ketik/balas langsung di ubin samping grup), label tetap baris alur pointer-events: none (tidak menutupi kolom ketik). Antar 1.0.16 + jalur A + kalibrasi + format data TIDAK berubah; seluruh regresi 1.0.4–1.0.21 lolos.');

  console.log('TES 1.0.21 LOLOS: SATU-SATUNYA perubahan = jendela/tata letak (perintah pemilik "tampilan tetep kaya kita, hanya ditambah 5 jendela agent", meniru aplikasi rujukan: grup + semua jendela agen terlihat berdampingan). Parkir tak terlihat 1.0.11 (opacity 0, menutupi seluruh layar di belakang tampilan lain) DIGANTI panel tetap di kanan area utama (330px di 1.0.21; diperlebar 520px + interaktif di 1.0.22 — dinilai di bagian 30): #view-akun.hidden kini flex 0 0 <lebar panel> + opacity 1 (29: bukan opacity 0 / display:none / visibility:hidden), #webview-stack yang sama jadi kolom ubin — tiap webview berposisi relatif, flex berbagi tinggi panel, opacity 1, berlabel nama (wv-label, dipasang ensureWebview tepat sebelum webview-nya; label ikut nama tampil terbaru dan ikut terhapus saat akun dikeluarkan). Ruang akun penuh tetap seperti 1.0.20 (webview aktif ukuran penuh). Relay TIDAK berubah: relay.js tanpa token tampilan apa pun (29), antar 1.0.16 + panen jalur A + jalur B 1.0.20 utuh, kalibrasi + format data utuh, dua perbaikan UI 1.0.20 (scroll feed + titik hijau nofp) dipertahankan; seluruh regresi 1.0.4–1.0.20 lolos.');

  console.log('TES 1.0.20 LOLOS: basis 1.0.16 dipulihkan byte-for-byte dari app.asar zip 1.0.16 (metode pemulihan 1.0.18) — mekanisme klik-nama 1.0.18/1.0.19 (klikBukaPercakapan, conversationEntryRectScript, mp-kliknama, mp-klikrect, keadaanDaftarSnapshot) dan penjaga "tidak terbuka -> tidak diantar" DIBUANG seluruhnya (28d: tokennya absen di sumber, rumusan penjaga absen di app.js); antar kembali persis 1.0.16 tanpa penjaga/klik/muat ulang. Satu-satunya tambahan relay = PANEN JALUR B dari pratinjau daftar obrolan, menjawab pertanyaan pemilik "kenapa balasan mereka gak pernah ada di grup": panen 1.0.16 hanya membaca daftar pesan di dalam percakapan terbuka, jendela di halaman daftar tidak memuat balon satuan (berkas Manohara 01:59), tapi pratinjaunya hidup dan berubah (berkas Luna 02:29 + Manohara 01:59). (28a) parser segmen + penilai murni memanen balasan dari untai pratinjau dengan pencocokan entri dari TEKS TERKIRIM — nama anggota absen di untainya (kasus Ariel) tetap ketemu — dan waitReply ujung-ke-ujung memanennya (via pratinjau, diag memuat baseline + pratinjau terakhir); (28b) kasus Luna (daftar pesan sejati ada): jalur B tidak aktif, panen identik jalur A beda-himpunan; (28c) pratinjau diam -> timeout jujur null + diag membawa pratinjau baseline/terakhir untuk berkas diagnostik; assert sumber app.js: beforeMeta diteruskan ke waitReply, catatan "(pratinjau kepotong ...)" terpasang, berkas diagnostik memuat baris jalur B + pratinjau baseline/terakhir; (28e) dua perbaikan UI yang dipertahankan (scroll feed min-height:0 + titik hijau uji diri dengan cincin nofp). Seluruh regresi 1.0.4-1.0.16 lolos utuh.');

  console.log('TES 1.0.16 LOLOS: pemanen ditulis ulang dari bukti lapangan 1.0.15 (kirim realtime, panen 0 dari 5, bacaan terakhir "Kirim pesan" / gumpalan daftar obrolan padahal percakapan Luna TERBUKA dan balesannya ADA) + berkas lapangan 1.0.12 (daftar pesan=1 baris, pindai-luas memilih wadah akar, pengamat di header 0 sinyal): mpListFromInput memindai SEMUA tingkat leluhur kolom ketik kalibrasi dengan peringkat node balasan > bisa-scroll > terdekat > simpul berteks (bukan berhenti di tingkat pertama + jumlah teks saja), baris = satu pesan (pembungkus grup dipecah satu tingkat) dengan higiene placeholder + daftar obrolan/sidebar + pola kode yang dicerminkan validator host, pengamat menempel di daftar yang sama, sidik jari ikut sembuh lewat kolektor yang diperbaiki (jangkar menolak teks tak-valid), dan berkas panen-gagal kini memuat DUMP STRUKTUR DOM (wadah kandidat + baris diekstrak + baris dibuang + URL/judul webview) untuk snapshot sebelum kirim + polling terakhir — kegagalan berikutnya bisa dibedah dari berkasnya sendiri. Seluruh regresi 1.0.4–1.0.15 yang masih relevan lolos; assert 24b mode-longgar ditulis ulang terbuka karena validator 1.0.16 menutup lubang baris gabungan di semua mode.');

  console.log('TES 1.0.15 LOLOS: gerbang sidik jari 1.0.14 DIBUANG dari jalur antar (bukti lapangan ronde 00:17: vonis seragam "belum ada sidik jari percakapan" menahan pengiriman ke KELIMA akun — nol pesan terkirim, chat tiap akun kosong — padahal di versi <= 1.0.12 pengiriman selalu jalan); urutan ronde kembali ke perilaku yang terbukti mengantar: pemanasan (Relay.warmUp) -> snapshot -> kirim (sendWithRetry: Enter dua lapis + verifikasi terkirim + cadangan klik tombol kalibrasi), dan TIDAK ada pemeriksaan sidik jari yang bisa membatalkan pengiriman — uji 23d membuktikan webview di layar awal dengan penyiapan sidik jari "belum-ada-sidik-jari" TETAP mengantar (skrip isi kolom terpanggil, tanpa antar ulang). Sidik jari TURUN PANGKAT jadi penjaga PANEN saja: Relay.sidikJariUntukPanen menyiapkannya sebelum antar (tersimpan -> periksa cepat checkFingerprint; belum ada -> tangkap dari percakapan yang terbuka), penjaga di dalam waitReply tetap berjalan (maks 2x buka-kembali) dan vonis "percakapan tidak terbuka"/"belum-ada-sidik-jari" hanya hidup di status panen + berkas diagnostik; catatan timeout grup membedakan persis "pesan terantar, balasan tidak terpanen (sidik jari tidak ketemu)" / "(belum ada sidik jari percakapan)" dari catatan gagal antar. TEMUAN BENTUK DATA: kalibrasi semua versi hanya menyimpan SELECTOR { input, send, reply, at } — teks balon balasan tidak pernah tersimpan, jadi penurunan dari data tersimpan mustahil untuk kalibrasi warisan (fingerprintFromCalib jujur null, dibuktikan 25a dengan bentuk warisan realistis) dan obatnya tangkap dari DOM hidup: penyiapan panen menurunkannya (25a: derived, anchorText dari node calib.reply) dan uji diri menangkapnya OTOMATIS saat ruang akun membuka percakapan (25b) — tanpa tombol, tanpa kalibrasi ulang; tombol kunci + akhir kalibrasi tetap menangkap seperti 1.0.14. Seluruh pengaman lain dipertahankan (watchdog keras, diagnostik anti-senyap dengan baris sidik jari, anti-throttling, mode ketat panen, profil Bos, persona, mention, voice note, notifikasi, foto, lampiran) dan seluruh regresi 1.0.4–1.0.14 yang masih relevan lolos; assert yang mengunci perilaku gerbang (bagian 6, 23c/23d, assert gerbang di 23/24) ditulis ulang terbuka mengikuti penurunan pangkat ini.');

  console.log('TES 1.0.14 LOLOS: kunci URL diganti kunci SIDIK JARI percakapan — bukti penentu screenshot 23:43 (chat terbuka penuh, URL tetap https://muse.ai/) menutup mekanisme URL 1.0.12/1.0.13 (ensureLockedConversation/lockCurrentChat/isConversationUrl/penjaga opts.lockUrl DIBUANG dari relay; bidang URL warisan di file data diabaikan, tombol kunci + kalibrasi menangkap sidik jari lewat Relay.captureFingerprint dengan pemeriksaan struktural kolom ketik + daftar pesan >= 2 baris, dan halaman akar tanpa daftar pesan DITOLAK dengan banner langkah-langkah gaya 1.0.13); gerbang Relay.ensureFingerprintConversation memeriksa anchorText kalibrasi DI DALAM daftar pesan (checkFingerprint: pratinjau daftar obrolan yang memuat teks kalibrasi TIDAK dihitung ketemu — E(c)), membuka percakapan lewat klik entri daftar yang cocok lalu memeriksa ulang (E(b)), dan tetap tidak ketemu = vonis persis "percakapan tidak terbuka"; kalibrasi lama ikut ronde TANPA kalibrasi ulang (sidik jari diturunkan dari calib.fingerprint / anchorText warisan / percakapan yang terbuka, status per akun "Chat terkunci (sidik jari)"); waitReply membawa sidik jari sebagai pemicu mode ketat anti-salah-ambil 1.0.13 (kandidat hanya dari kolektor daftar pesan / tanda tangan; validator daftar nama berkas dipertahankan) dan diag mencatat "Sidik jari: ketemu/tidak di daftar pesan" untuk berkas diagnostik; kasus Luna terpanen lewat kolektor daftar pesan dalam mode ketat; seluruh pengaman 1.0.10–1.0.13 lain dipertahankan dan seluruh regresi 1.0.4–1.0.12 lolos (assert gerbang/status/URL di bagian 6/22/23/24 disesuaikan terbuka ke sidik jari).');


  console.log('TES 1.0.11 LOLOS: anti-beku latar terpasang di sumber (webpreferences backgroundThrottling=false pada webview + setBackgroundThrottling(false) per webContents + powerSaveBlocker prevent-app-suspension di main.js; webview anggota tidak pernah display:none — yang tidak aktif opacity 0 tetap tergambar, dan #view-akun.hidden diparkir tergambar berukuran penuh, bukan display:none); pindai-luas higienis (elemen SCRIPT/STYLE/NOSCRIPT/TEMPLATE dilewati — teks flight Next.js tidak pernah jadi baris; wadah BODY utuh DITOLAK dengan tanda ditolak=body) dan validator host menyaring pola kode (__next_f, $RC(, $RS(, performance.now, function(, TURBOPACK, window.__) dengan alasan tercatat di evaluateRows, sementara balasan asli Luna tetap lolos; gerbang percakapan Relay.ensureConversation/openConversation: kolom sudah ada = terbuka tanpa klik, halaman daftar DIPULIHKAN lewat klik entri daftar obrolan (petunjuk persona/nama + penanda pratinjau), dan daftar yang tidak membuka apa pun menghasilkan vonis persis "percakapan tidak terbuka" dengan cepat — jalur ronde + diskusi melewatinya, feed menyebutnya persis, berkas diagnostik memuat baris Status percakapan, dan kalibrasi baru menyimpan URL chat untuk pemulihan langsung; struktur jebakan Luna tetap terpanen lewat tanda tangan.');

  console.log('TES 1.0.10 LOLOS: watchdog keras berbasis timer host memutus jalur yang loop pollingnya mati total (guest tidak pernah menjawab) tepat pada batasnya dan mencatatnya di diag — termasuk pemasangan pengamat yang menggantung; rantai kolektor snapshotRows (tanda tangan -> pindai-luas -> node kalibrasi) mengambil alih saat tanda tangan menemukan < 2 baris: pindai-luas mengumpulkan baris wadah daftar pesan berkelas campur, meta mencatat kolektor aktif + jumlah baris tiap kolektor (rantai), dan panen balasan baru berhasil lewat beforeSet pindai-luas; tulis berkas diagnostik yang dipaksa gagal melempar di Store dan rumusan feed "Berkas diagnostik gagal ditulis: …" terpasang di sumber app.js (anti-senyap), jalur sehat menulis berkas persis; struktur jebakan berkas lapangan 1.0.8 tetap terpanen lewat tingkat tanda tangan (aktif=tanda tangan); uji diri memakai snapshotRows yang sama (rantai yang sama dengan ronde).');

  console.log('TES 1.0.9 LOLOS: kolektor global bertanda tangan struktural mereproduksi jebakan satu-node bukti lapangan 1.0.8 (node kalibrasi terkurung sendirian, beforeSet lama = 1 baris) dan mengembalikan SEMUA baris bertanda tangan sama sehalaman (5 baris, urutan dokumen, meta sigTotal/sigArea/rowsCount + wadah daftar-pesan), jangkar terbukti tetap terpaku di teks node kalibrasi pada struktur yang sama sementara beda-himpunan memanen balasan barunya, pengamat terpasang pada wadah daftar hasil penemuan global (bukan wadah jebakan), snapshot tepat 1 baris tersedia sebagai bahan status uji diri "satu" (aturan >= 2 baris untuk hijau + teks "kolektor hanya melihat satu balon" + titik .warn terpasang di sumber), dan berkas diagnostik memuat ringkasan kolektor sebelum kirim + polling terakhir.');

  console.log('TES 1.0.8 LOLOS: beda-himpunan multiset (kembar teks tetap terdeteksi, pesan terkirim dikecualikan, aturan posisi + alasan tolak tercatat), kandidat streaming dipanen sesudah stabil 2 polling, pengamat MutationObserver meneriakkan sinyal saat node baru disisipkan dan sinyal membangunkan waitReply tanpa menunggu polling 60 detik, pengamat gagal pasang -> polling lambat tetap memanen + kegagalan tercatat, timeout mengisi diag lengkap untuk kamera diagnostik (beforeCount + rowsDetail berstatus + status pengamat), dan kewajiban sumber 1.0.8 utuh (snapshot sebelum kirim, berkas panen-gagal + rujukannya di catatan feed, baris "Jangkar panen: tidak terbentuk", uji diri + titik status sidebar, jembatan diag:write, label versi tercetak).');

  console.log('TES 1.0.7 LOLOS: jangkar probe kemunculan terakhir (kasus lapangan test/Test direproduksi di DOM palsu: balasan kedua terpanen, anchorText menunjuk node Test), identitas node (balasan identik-teks dari node baru diterima ujung-ke-ujung lewat readBaseline+waitReply; node baseline sendiri tertolak), jangkar cadangan identitas (kasus banyak-node selector balasan-saja + kasus posisi baris beda tag), diagnostik per jalur memuat probe + anchorText, DAN ronde paralel: fase antar Promise.all mendahului fase panen Promise.all, kedua antar selesai sebelum panen pertama, balasan anggota cepat masuk duluan, diskusi tetap sesudah ronde utama.');

  console.log('SEMUA TES RELAY LOLOS: warmUp menunggu guest belum siap sampai kolom muncul, reload tepat sekali (sukses maupun menyerah jujur), sendWithRetry mengantar ulang sekali sesudah reload untuk script error + kolom tak ditemukan, gagal total melempar error pertama, app.js memanaskan dengan status "Menyiapkan …" di ronde utama + diskusi, main.js tetap polos ala 1.0.0, validasi panen menolak "0:00"/pola waktu/angka UI (waitReply berakhir null, balasan asli tetap diterima), skrip suntik tahan error melawan dokumen bermusuhan (selector rusak + descriptor hilang -> ok:false yang jelas, jalur sehat tetap ok:true), DAN 1.0.5: kirim jalur utama Enter (isi kolom terverifikasi -> Enter skrip + sendInputEvent tepercaya -> verifikasi terkirim; tombol kalibrasi hanya cadangan dan tidak disentuh bila Enter berhasil; keduanya gagal -> error jelas; kalibrasi tanpa titik tombol tetap bisa mengirim), skrip Enter/verifikasi berperilaku benar di dokumen palsu, deteksi voice note mengklasifikasi balasan (balon audio/durasi+tombol = voice; waveform/composer-perekam di level halaman = voice; tombol stop di chat teks tidak salah terbaca; bermusuhan = none) dan app.js mencatat "menjawab dengan voice note" bukan "belum menjawab", suara notifikasi terpasang (saklar #btn-notif, cooldown, default nyala di settings, pemicu balasan grup + diskusi + pengawas ruang personal berkala dengan sinkronisasi baseline).');

}

main().catch((err) => { console.error(err); process.exit(1); });
