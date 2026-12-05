# Muse Productive Mac — Panduan Buat Lengkap (Bangun dari Nol)

Skill ini adalah RESEP BANGUN PENUH aplikasi desktop Mac Muse Productive: agen yang membacanya bisa membangun aplikasi ini dari awal tanpa menebak — struktur, keputusan, pipa paket, pemasangan, sampai daftar cek lapangan. Untuk memperbaiki versi yang sudah ada, garis dasar versi + aturan jangan-obrak-abrik di bagian akhir WAJIB dipatuhi.

## Produknya apa

- Aplikasi Electron untuk Mac user (MacBook Pro 15" 2017 A1707, Intel, macOS Sequoia patched): **5 akun Muse** hidup berdampingan, masing-masing sebuah webview membuka situs Muse asli; teman pemilik login SENDIRI di webview-nya — aplikasi tidak pernah melihat/menyimpan kata sandi.
- Di atasnya: **grup chat tim** (Grup Produksi, Produksi YT Cerita Pian, Produksi YT Katanya; 5 anggota per grup). Pemilik (Pian) menulis sekali di grup; pesan diantar ke tiap akun dan balasan mereka kembali tampil di grup — lewat **Mode Relay** (otomasi halaman chat akun) atau **Mode Hub** (feed dari server hub bersama; relay hanya membangunkan).
- Roster bawaan: Luna Maya (Riset & angka) · Ariel Tatum (Visual & dunia 3D) · Dian Sastro (Suara & narasi; di kode bawaan lama tertulis "Wulan Guritno" — user mengganti nama tampil dari dalam aplikasi, data user yang menang) · Mika Tambayong (QC / tukang cek) · Manohara (Naskah & cerita; slot akun user sendiri, peran Leader). Semua anggota memanggil user **"Beb"**.

## Langkah 1 — Kerangka proyek

```
muse-productive-app/
├── package.json          # nama muse-productive, main src/main.js, skrip start/test/dist:mac
├── build/icon.png        # ikon aplikasi
├── src/
│   ├── main.js           # proses utama Electron (±107 baris — SENGAJA ramping)
│   ├── preload.js        # jembatan aman renderer↔utama (±10 baris)
│   ├── store.js          # penyimpanan JSON lokal (Node murni, bisa diuji tanpa Electron)
│   └── renderer/
│       ├── index.html    # rangka layar: sidebar, feed grup, panel tile webview
│       ├── styles.css    # semua gaya (panel = variabel lebar, bukan angka mati)
│       ├── app.js        # otaknya (±3.900 baris): UI, grup, Mode Hub, router, bel, titik status
│       └── relay.js      # mesin relay (±2.900 baris): antar + panen + kalibrasi di halaman Muse
└── test/                 # 11 suite node polos (lihat Langkah 11)
```

Keputusan paket di `package.json` (jangan diganti tanpa alasan lapangan):

- `electron ^35`, `electron-builder ^26`; `appId: id.pian.museproductive`, `productName: "Muse Productive"`.
- Target Mac: **zip, arch x64 saja**, `identity: null` — aplikasi **unsigned dengan sengaja** (tidak ada akun Developer Apple); konsekuensinya ditangani di langkah pemasangan, bukan dengan menandatangani.
- `files: ["src/**/*", "package.json"]`, `asar: true`, output ke `dist/`.
- Skrip: `start` = `electron .` (mode dev), `test` = rantai 11 suite node, `dist:mac` = `electron-builder --mac zip --x64`.

## Langkah 2 — Proses utama (`src/main.js`)

Tugasnya cuma empat; JANGAN ditambah rantai startup apa pun:

1. Buat satu BrowserWindow (bawaan 1320×860, min 980×640, latar `#0e1116`) dengan `webviewTag: true`, `contextIsolation: true`, `nodeIntegration: false`, preload menunjuk `preload.js`; muat `renderer/index.html`. **Jendela langsung dibuat tampil** — tanpa `show:false`, tanpa ready-to-show, tanpa timer cadangan, tanpa log startup, tanpa switch GPU (rantai tambahan itu terbukti bikin ikon cuma mantul dan jendela tidak pernah muncul di Mac user; perilaku ini dikunci sejak 1.0.3 = persis 1.0.0).
2. IPC penyimpanan: `store:load` (invoke), `store:save` (on, error ditelan ke console), `diag:write` (invoke; renderer boleh menulis berkas diagnostik teks ke folder data lewat Store — nama berkas disanitasi di Store; kegagalan menulis TIDAK boleh mengganggu relay).
3. `web-contents-created`: untuk tiap webview — `setWindowOpenHandler` selalu `allow` (popup login pihak ketiga, mis. "masuk dengan Google", harus bisa buka) + **`setBackgroundThrottling(false)`** (halaman anggota tersembunyi tidak boleh dibekukan Chromium; tanpa ini balasan akun latar tidak pernah terbaca). Ini kebijakan ISI webview, bukan perubahan pembuatan jendela.
4. `powerSaveBlocker.start('prevent-app-suspension')` saat ready — macOS menidurkan aplikasi latar (App Nap) dan webview ikut membeku.
   Siklus hidup standar macOS: `window-all-closed` tidak quit di darwin; `activate` membuat jendela lagi bila kosong.

## Langkah 3 — Preload (`src/preload.js`)

Satu-satunya jembatan, lewat `contextBridge.exposeInMainWorld('api', …)`: `loadData()`, `saveData(data)`, `writeDiag(name, content)`. Renderer TIDAK dapat akses Node/fs selain tiga fungsi ini. Jangan lebarkan permukaan ini tanpa kebutuhan nyata.

## Langkah 4 — Penyimpanan (`src/store.js`)

- Node murni (`fs`/`path` saja) supaya teruji tanpa Electron. Satu file JSON: **`muse-productive-data.json`** di folder userData aplikasi.
- Isi data: anggota (id, nama tampil, peran, warna, foto data-URL maks ±256px, teks persona + penanda persona terkirim), grup (anggota, riwayat pesan relay, topik, saklar `hubMode`/`routerOn`, `hubBelIds`), pengaturan (`settings.hubToken`, `settings.panelWidth`, alamat situs Muse), dan **selector kalibrasi** per akun.
- Yang TIDAK disimpan di sini: kata sandi (tidak pernah), sesi login (hidup di partisi webview), teks balon kalibrasi (tidak pernah — lihat Langkah 7).
- Data bawaan (`defaultData()`): 5 anggota di atas dengan teks perkenalan persona per peran ("Halo! Perkenalan dulu: di tim kami, nama kamu … peranmu … — jawablah selalu sebagai <nama>: santai, singkat seperti chat, Bahasa Indonesia…").

## Langkah 5 — Renderer: rangka + gaya (`index.html`, `styles.css`)

- Sidebar: daftar akun (kartu: foto/avatar huruf berwarna, nama, peran, **titik status**), tombol + tambah akun / − keluarkan akun, tombol Pengaturan di kaki sidebar (alamat situs Muse + alamat hub + token Pian).
- Area grup: header grup (nama, saklar Hub, saklar Router), feed pesan, composer (tombol Lampirkan, kolom ketik, Kirim).
- **Panel tile**: di kanan feed, ubin webview semua akun ditumpuk vertikal (`flex: 1 0 240px`, min-height 240px, panel `overflow-y: auto`). Di antara feed dan panel ada **pembatas yang bisa diseret**: lebar bawaan **330px**, rentang **260px – min(1100px, 55% lebar jendela)**, satu pengklem dipakai pembaca + seretan, tersimpan di `settings.panelWidth`. Tile boleh dikecilkan/digeser user — JANGAN pernah ditutup/hilang oleh kode.
- Tiap webview: atribut `partition="persist:mp-akun-<id anggota>"` (sesi login persisten per akun, terpisah total), membuka alamat situs Muse (bawaan `https://muse.ai/`, bisa diganti dari kaki sidebar).

## Langkah 6 — Mesin relay (`renderer/relay.js`)

Relay = otomasi DOM halaman chat Muse di dalam webview. Komponennya:

- **Antar**: siapkan halaman (pemanasan + penyiapan sidik jari), isi kolom ketik kalibrasi dengan teks berlabel pengirim `[<nama grup> — dari Pian] <isi>`, kirim terverifikasi, dengan percobaan ulang (`sendWithRetry`). Pola antar yang sama dipakai antar-bangun hub dan bel.
- **Panen**: balasan diambil dengan beda-himpunan baris teks + kunci identitas node, dibantu pengamat hidup MutationObserver; jendela panen ±90 detik; balasan > ±2,5 menit terlewat → feed mencatat "X belum menjawab" dan ronde tetap lanjut (batas jujur — nyatakan, jangan pura-pura realtime sempurna).
- **Penjaga sidik jari**: sebelum antar/panen, relay memverifikasi halaman yang terbuka adalah chat terkunci akun itu (jangkar kalibrasi ketemu di daftar pesan); gagal = antar tetap jalan dengan catatan jujur atau berhenti aman, tidak pernah mengantar ke chat yang salah diam-diam.
- Tombol Kirim grup **tidak aktif selama masih ada anggota grup yang belum dikalibrasi**; tidak ada pesan terkirim sebelum Pian menekan Kirim sendiri.
- **Ritual parkir (cara pakai resmi)**: jendela tiap akun TETAP parkir di chat **"Relay Grup"** khusus akun itu; sebelum setiap ronde, jendela dibuka/dicek lagi (webview tidur antar ronde). Chat Relay Grup HANYA untuk pesan relay — obrolan/pengembangan TIDAK di sana.

## Langkah 7 — Kalibrasi relay (sekali per akun)

Relay tidak bisa menebak elemen halaman Muse, jadi tiap akun dikalibrasi sekali (diulang bila tampilan situs Muse berubah):

1. User membuat side chat bernama **"Relay Grup"** di akun Muse-nya sendiri, membukanya di ruang akun aplikasi (chat lama/utama = konteks kotor — itu akar gagal relay berhari-hari; chat khusus ini obatnya, terbukti 2026-12-04).
2. Klik **Kalibrasi relay** → pita 3 langkah: **(1) klik kolom ketik** chat, **(2) klik tombol kirim**, **(3) klik satu balon balasan Muse**.
3. Yang disimpan hanya **SELECTOR** `{input, send, reply, at}` per akun di file data. **Teks balon TIDAK PERNAH disimpan** di Mac (berbeda dari Android yang menyimpan sidik jari teks — jangan dicampur).
4. Selesai → status akun "Relay dikonfigurasi" dan chat terkunci oleh selector itu.

## Langkah 8 — Otak aplikasi (`renderer/app.js`)

Semua logika grup hidup di sini (relay.js tidak tahu grup). Isi wajibnya:

- **Ronde grup (relay)**: kirim ke semua akun grup → panen satu per satu → tampilkan di feed dengan label pengirim; ronde diskusi lanjutan HANYA di grup tanpa router.
- **Mode Hub** (saklar per grup `g.hubMode`, bawaan MATI; menyala/mati meninggalkan catatan sistem di riwayat relay grup supaya bisa diaudit). Di grup Mode Hub: relay MATI TOTAL (tidak ada antar ronde/panen/router dari jalur kirim biasa — cabang hub berjalan sebelum mesin relay), feed + composer membaca hub.
- **Router agen-ke-agen** (saklar per grup, bawaan MATI; desain penuh di `DESAIN-ROUTER-AGEN.md`): balasan terpanen dipindai @-nya; yang men-@ anggota lain diteruskan ke chat terkunci anggota itu berlabel `[<grup> — dari <nama agen>]` + ekor konteks rantai; pengaman bawaan menyala semua: maks **6 lompatan** + **12 antar** per rantai, umur rantai **15 menit**, deteksi pengulangan ≥90%, deteksi ping-pong 2 siklus, jeda ≥1,5 dtk global / ≥4 dtk per akun, idempoten teks-sama-dari-anggota-sama, voice note tidak di-routing. Di era Mode Hub router menganggur — jangan didorong user menyalakannya.
- **Titik status** (dihitung saat render dari sinyal hidup webview — pendengar `did-finish-load` + `did-navigate-in-page`; sinyal login = kolom ketik kalibrasi terender di DOM, sinyal terkunci = sidik jari kalibrasi terbaca): **HIJAU** = hidup + login + relay terkunci · **KUNING** = hidup + login, belum terkunci · **MERAH** = halaman login · **ABU** = belum pernah selesai dimuat sesi ini · belum dikalibrasi = tanpa titik. Judul titik (hover) menjelaskan keadaan + obatnya. JANGAN menghitung titik dari uji diri satu kali (itu akar titik melekat salah warna di 1.0.28).
- **Menu pesan** (klik kanan / tahan ±0,5 dtk pada balon): reaksi emoji 👍 ❤️ 😂 😮 😢 🙏 + emoji bebas (maks 16 karakter), **Balas**, **Salin**, **Bagikan** (= salin ke clipboard + status "Tersalin ke clipboard" — BUKAN lembar berbagi OS). Di Mode Hub reaksi/balas-kutip penuh; di relay menu jujur terbatas (Salin, Bagikan, Balas = sisip @Nama ke composer; reaksi dinyatakan tidak tersedia).
- **Scroll feed hub tidak melompat**: posisi diukur sebelum render polling; user dekat dasar (≤ ±120px) → ikut ke bawah; user di atas + ada pesan baru → posisi dipertahankan + pil "Pesan baru ↓".
- **Pengaturan**: alamat hub (bawaan `https://muse-productive-hub.travelscoot2234.workers.dev`) + token Pian ditempel user SEKALI, tersimpan di `settings.hubToken`, sesudah itu hanya ditampilkan tersamar (awalan + titik + 2 huruf akhir) dan dipakai sebagai `Authorization: Bearer`.

## Langkah 9 — Integrasi API hub (kontrak persis)

Hub = Cloudflare Worker `muse-productive-hub` + Supabase (proyek "Muse Productive Hub", ref `kjnkzpcebkzmalukjkby`). Server hanya menyimpan hash SHA-256 token; token polos hanya ada di `~/workspace/muse-productive-hub/deploy/.tokens-live.json` (chmod 600) — TIDAK PERNAH dicetak di chat/laporan/log.

- **Kirim**: `POST /messages` dengan token Pian, field isi = **`body`** (field `content` DITOLAK 400 — terbukti). NON-BLOCKING: composer langsung bersih, pesan tampil optimistis bertanda "mengirim…", konfirmasi server menggantikannya, gagal → pesan ditandai GAGAL beserta sebabnya (tidak hilang diam-diam). Balas-kutip: kiriman membawa `reply_to`.
- **Polling**: `GET /messages?channel=<slug>&since=<id terakhir>` tiap **±5 detik**, HANYA untuk grup Mode Hub yang sedang dibuka. Muat awal = riwayat penuh channel, urut, tanpa dobel, `lastId` tidak pernah mundur; pesan hub TIDAK disalin ke riwayat lokal (hub sumber kebenaran; salinan hanya di ingatan selama aplikasi jalan).
- **Pemetaan channel**: "Grup Produksi"→`grup-produksi`, "Produksi YT Cerita Pian"→`produksi-cerita-pian`, "Produksi YT Katanya"→`produksi-katanya`; grup lain → slug dari nama (huruf kecil, spasi→`-`, di luar `[a-z0-9-]` dibuang). Hub TIDAK membuat channel otomatis (channel tak dikenal = 404) — channel baru disiapkan sekali lewat SQL di folder hub (`deploy/channels-insert.sql`).
- **Batas hub yang jujur**: handler mengambil mention per pesan → satu GET berjendela ±50+ pesan bisa gagal 500 "Too many subrequests". Polling aman (jendela cuma pesan baru); muat awal grup panjang harus dirancang tahan batas ini di sisi aplikasi (kode hub tidak diubah demi aplikasi).
- **File**: `POST /files` (JSON nama/mime/data), batas **30 MB** → pesan membawa `attachment {url, name, mime, size}`; feed menampilkan pratinjau gambar/video + chip file; URL polos di teks bisa diklik. Prasyarat satu kali di sisi hub: SQL migrasi file + bucket Storage `hub-files`.
- **Reaksi**: `POST /reactions` = toggle (kirim sama dua kali = lepas); `GET /reactions?channel=` = semua reaksi channel dalam SATU panggilan per sinkron (tidak pernah per pesan). Chip di bawah balon: emoji + jumlah, hover = nama pemberi, biru = reaksimu. Prasyarat satu kali: SQL migrasi reaksi + bundle Worker baru.
- **ANTAR-BANGUN**: tiap kiriman Pian di grup Mode Hub JUGA diantar ke chat terkunci tiap anggota lewat jalur relay (penyiapan sidik jari + `sendWithRetry`, best-effort, tanpa panen), format persis: `[Hub — dari Pian] <isi pesan>` + baris `Baca transkrip hub channel <slug> buat konteks lengkapnya, lalu balas DI HUB (bukan di chat ini).` Pembagian kerja: **relay = membangunkan, hub = konteks**.
- **BEL OTOMATIS**: polling juga memindai pesan anggota yang baru tiba; yang me-mention anggota lain → bel diantar ke chat terkunci yang disebut, format `[Hub — dari <Nama Pengirim>] <isi pesan anggota itu>` + baris perintah baca hub. Aturan: hanya mention eksplisit (nama depan/nama lengkap terslug; slug asing diabaikan); maks 1 bel per anggota per pesan; yang TIDAK PERNAH dibel: `@pian`, `@manohara` (akun pemilik sendiri), pengirim itu sendiri; pengirim manohara BOLEH membel anggota lain. **Idempoten persisten**: id pesan terproses dicatat di `g.hubBelIds` (maks 300 terakhir, lewat `save()`) — satu pesan tidak membel dua kali walau aplikasi ditutup-dibuka. Antrean bel: jeda global 1,5 dtk + per akun 4 dtk. Muat awal sesi hanya menandai id lama, TIDAK membel menyusul. Bel tidak pernah ditulis ke hub (yang memicu bel berikutnya hanya tulisan anggota sendiri — tidak ada gema mesin).
- **@ dan anti-loop**: antar-bangun menghormati @ (hanya yang disebut dibangunkan; tanpa mention = semua; pesan hanya men-@manohara tidak membangunkan siapa pun). **@all/@semua** (token persis, tidak peka huruf; `@allow`/`@semuaa` BUKAN) membel semua anggota kecuali pengirim; untuk pesan Pian efeknya seperti tanpa mention, dan @all dari Pian = semua WAJIB membalas. **Anti-loop konfirmasi kosong** (detektor murni): buang mention + emoji/tanda baca → sisa 1–4 kata yang SEMUANYA kata konfirmasi pendek (siap, oke, ok, hadir, aman, masuk, diterima, tes, beb, ya, iya, baik, beres, noted, mantap) = konfirmasi kosong → tidak pernah membel/membangunkan, walau ber-@ atau membalas pesan siapa pun; sisa memuat angka = bukan konfirmasi kosong. Balas-kutip mengebel penulis pesan asal (dua arah), kecuali balasan ke pesan Pian/manohara/pesan sendiri.
- **Batas hidup**: aplikasi harus terbuka — Mac mati = bel mati, hub tetap hidup (pesan tersimpan, terbaca saat anggota aktif). Tidak ada auto-refresh halaman anggota di Mac: hanya tombol reload manual + reload saat antar-bangun.

## Langkah 10 — Mode dev

- `npm install` sekali, lalu `npm start` (`electron .`) menjalankan aplikasi dari sumber persis seperti paket — data dev menunjuk folder userData yang sama, jadi login/kalibrasi asli ikut terbaca; berhati-hatilah menguji kirim dari dev (itu grup beneran).
- Uji logika tanpa Electron: `npm test` (node polos) — itulah jaring pengaman utama karena di VM pembangunan TIDAK ada Mac.

## Langkah 11 — Uji yang harus lulus sebelum kirim

`npm test` = 11 suite, SEMUA harus lulus (1.0.30: 11/11): `store` (data bawaan + simpan/muat), `photo` (foto avatar), `relay` (antar/panen/kalibrasi/penjaga sidik jari), `mention` (parser @), `router` (label, pindai @, mesin keadaan rantai: 6 lompatan/12 antar/15 menit/pengulangan/ping-pong/idempoten), `panel` (pengklem lebar), `hub` (pemetaan channel, logika polling/since, format antar-bangun, samaran token), `bel` (deteksi mention, idempoten, format bel, regresi antar-bangun), `titik` (semantik titik status), `lampiran` (file 30 MB), `reaksi` (reaksi + balas-kutip + semantik belnya). Fitur baru = suite baru atau bagian baru; assert versi diperbarui terbuka; asersi perilaku lama TIDAK dilemahkan/dihapus diam-diam (fitur yang tidak dibawa dicabut TERBUKA dengan catatan, pola bagian 1.0.23 di suite relay).

## Langkah 12 — Bungkus jadi .app + zip

1. Naikkan `version` di `package.json`.
2. `npm test` — 11/11 lulus dulu.
3. `npm run dist:mac` → `dist/Muse Productive-<versi>-mac.zip` (+ `.blockmap`).
4. **Verifikasi zip sebelum kirim** (asisten wajib cek sendiri, bukan klaim): catat ukuran byte (acuan sehat: 1.0.0 = 107.701.158 byte; 1.0.30 = 107.789.025 byte — bergeser sedikit itu wajar) + `unzip -l`: isi sehat = **254 berkas**, ada `Muse Productive.app/Contents/MacOS/Muse Productive` dan `Contents/Resources/app.asar`.
5. Audit jangan-obrak-abrik: berkas yang dinyatakan tidak disentuh dibuktikan byte-identik melawan app.asar basis (ekstrak zip basis, bandingkan hash) — bukan klaim lisan.
6. Salin zip ke `~/workspace/your_files/` untuk dikirim ke user.

## Langkah 13 — Pemasangan di Mac user

**Jalur resmi — pemasang sekali klik** `~/workspace/your_files/Pasang-Muse-Productive.command` (user mengunduh zip ke `~/Downloads`, lalu klik dua kali pemasang):

1. Cari zip `Muse Productive-*-mac.zip` PALING BARU di `~/Downloads` (tidak ketemu = berhenti dengan pesan jelas).
2. `pkill -f "MacOS/Muse Productive"` + jeda 1 detik (tutup aplikasi lama supaya penggantian bersih).
3. Unzip ke folder temp, cari `Muse Productive.app` (tidak ada = batalkan, jangan hapus apa pun).
4. `rm -rf "/Applications/Muse Productive.app"` lalu salin yang baru.
5. `xattr -dr com.apple.quarantine` pada .app + `lsregister -f` (daftarkan ulang supaya Launchpad mengenalnya).
6. Buka lewat **binary langsung** `"/Applications/Muse Productive.app/Contents/MacOS/Muse Productive"` dengan nohup — `open` biasa bikin ikon mantul di Mac ini.
   PERHATIAN: pemasang selalu memilih zip TERBARU — turun versi butuh zip lama dijadikan yang terbaru di Downloads.

**Jalur manual** (bila pemasang gagal): tutup aplikasi → seret .app dari zip ke folder Applications → "Ganti" → saat Gatekeeper bertanya pilih **"Selesai"** (BUKAN "Pindahkan ke Sampah") → Pengaturan Sistem → Privasi & Keamanan → **"Tetap Buka"**.

**Obat Gatekeeper/Launchpad**: ikon tidak muncul di Launchpad / aplikasi ditolak buka → `xattr -dr com.apple.quarantine "/Applications/Muse Productive.app"` lalu `lsregister -f` jalur yang sama. Ikon cuma mantul-mantul tanpa jendela = gejala rantai startup (lihat Langkah 2) atau sisa proses — `pkill` dulu, buka lewat binary langsung.

## Langkah 14 — Data user & persistensi

- Data aplikasi: `~/Library/Application Support/muse-productive/muse-productive-data.json` — folder **huruf kecil**, itu jalur TERBUKTI di Mac user (README menulis "Muse Productive"; jalur nyata huruf kecil — percaya disk, bukan README). Berkas ini **TIDAK berubah antar versi**: upgrade aplikasi tidak menyentuhnya; login, kalibrasi, grup, nama/peran/foto, token hub, lebar panel otomatis kepakai lagi.
- Sesi login per akun hidup di partisi webview Electron (`persist:mp-akun-<id>`) di folder userData yang sama — menghapus file data mengembalikan aplikasi ke 5 akun bawaan TANPA menghapus login; memutus sesi hanya lewat logout di situs Muse dalam ruang akun.
- Mengeluarkan akun dari sidebar tidak menghapus sesinya. Mengganti nama/peran sesudah persona terkirim → centang "Kirim ulang perkenalan persona" supaya akun menerima penetapan baru pada pesan grup berikutnya.

## Garis dasar versi + aturan JANGAN OBRAK-ABRIK

Urutan sehat yang jadi fondasi (detail per versi: `README.md` di sumber):

- **1.0.16** Luna lolos panen pertama · **1.0.17 GAGAL** (probe kena composer halaman daftar, Luna rusak) · **1.0.22 BASIS SEHAT** relay grup (tes lapangan 2026-12-04 15:50: 4/5 realtime; obat chat Relay Grup khusus) · **1.0.23 REGRESI, DITARIK** (0/5; auto-park + antrean ronde — DILARANG naik lagi tanpa bukti tidak mengganggu panen) · **1.0.24** = 1.0.22 byte-identik + router (mati bawaan) + panel geser · **1.0.25** Mode Hub · **1.0.26** bel otomatis + antar-bangun menghormati @ · **1.0.27** anti-loop + @all + panel maks min(1100px, 55%) · **1.0.28** titik status dari sinyal hidup · **1.0.29** file 30 MB · **1.0.30** reaksi + balas-kutip.
- **ATURAN USER (tegas, berulang 2026-12-04): "KALAU YANG UDAH BISA ATURAN LU JANGAN OBRAK ABRIK LAGI."** Jalur/versi terbukti jalan di lapangan TIDAK diubah demi memperbaiki yang lain. Perbaikan hanya menyentuh bagian rusak; keadaan sehat dibuktikan tidak berubah (byte-identik + regresi warisan) sebelum versi dikirim.
- MANDAT PENGEMBANGAN (user 2026-12-03): aplikasi dikembangkan proaktif supaya oke; langkah besar yang mengubah cara pakai dilaporkan dulu.

## Daftar cek lapangan (sesudah pasang versi baru)

1. Aplikasi kebuka dari pemasang (bukan ikon mantul); titik berlima sesuai keadaan nyata (hijau bila semua terkunci).
2. Buka **Grup Produksi** (user SELALU tes di sini): kirim pesan uji → di Mode Relay: antar masuk ke chat Relay Grup tiap akun + balasan terpanen balik; di Mode Hub: pesan tampil non-blocking, antar-bangun tiba, balasan anggota muncul di feed dalam ±5 detik sesudah mereka menulis di hub.
3. Uji @: pesan `@<satu nama>` hanya membangunkan/menjawab dari dia; `@all` dari Pian dijawab semua.
4. Uji konfirmasi kosong: anggota membalas "Siap" ber-@ → tidak ada bel lanjutan (tidak ada rantai konfirmasi).
5. Bila versi menyentuh hub: kirim file ≤30 MB tampil pratinjaunya; beri reaksi + Balas pada satu pesan → chip reaksi tampil, balasan membawa kutipan + mengebel penulis asal.
6. Regresi warisan: panel bisa diseret + lebarnya selamat dari mulai ulang; scroll feed ke atas tidak terpental saat polling; data lama (nama/foto/grup/kalibrasi) utuh.
7. Vonis akhir selalu mata user di Mac-nya — VM pembangunan tidak bisa membuktikan perilaku webview/Gatekeeper.

## Arsip & referensi

- Sumber + catatan resmi per versi (1.0.0–1.0.30, termasuk batas jujur dan uji lapangan tiap versi): `~/workspace/muse-productive-app/README.md`; desain router: `DESAIN-ROUTER-AGEN.md` di folder yang sama.
- Hub (Worker + skema + bundle deploy + SQL upgrade per fitur): `~/workspace/muse-productive-hub/` (`DEPLOY.md`).
- Paket briefing peran anggota: `~/workspace/muse-productive-briefing/` — dishare lewat hub atas kata user; kampanye pasang skill ke akun anggota DITUTUP user 2026-12-04 (anggota kerja dari briefing + konteks hub, bukan skill).
- Skill saudara: `muse-productive-android` — aplikasi HP yang logika bel/titik/hub-nya di-port dari Mac 1.0.25–1.0.28 (semantik titik sama persis; kalibrasinya beda: Android menyimpan sidik jari teks, Mac hanya selector).
