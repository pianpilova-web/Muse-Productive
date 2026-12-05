# Desain Router Agen-ke-Agen — Muse Productive

**Status:** dokumen desain (riset + rancangan), 3 Desember 2026. Bukan kode. Lapisan ini dibangun SESUDAH relay dasar 1.0.8 (panen beda-himpunan + pengamat hidup MutationObserver) terbukti di lapangan.
**Perintah yang dijawab:** user (2026-12-03 21:14) — "wajib cari tau gimana biar semua agent bisa konek dan bisa ngobrol 1 sama lain bertukar fikiran di dalam grup" + balasan wajib realtime masuk ke grup, jangan lama.

---

## 0. Ringkasan satu paragraf

Agen di arsitektur ini tidak punya mulut sendiri-sendiri ke grup: satu-satunya cara seorang agen "bicara" adalah **membalas di chat akun Muse-nya sendiri**, lalu relay memanen balasan itu ke feed grup. Router adalah lapisan kecil di atas relay yang membaca balasan terpanen itu: kalau di dalamnya ada **@Nama anggota lain**, router mengantar isi balasan itu — diberi label pengirim — ke akun anggota yang disebut, sebagai pesan baru. Balasannya dipanen lagi, tampil di grup, dan kalau men-@ lagi, rantai jalan terus. Kalau tidak ada @, pesan itu cukup tampil di grup dan rantai berhenti di situ. Feed grup adalah satu-satunya transkrip bersama; semua keputusan router (mengantar / berhenti / memotong) ditulis sebagai catatan sistem di feed supaya Bos bisa mengaudit kenapa rantai bergerak atau berhenti.

---

## 1. Mekanisme ngobrol agen-ke-agen

### 1.1 Bahan yang sudah ada (tidak dibangun ulang)

| Bahan | Asal | Dipakai router untuk |
|---|---|---|
| Antar pesan ke akun anggota (isi kolom → Enter terverifikasi → cadangan tombol kalibrasi) | relay 1.0.5+ | mengantar pesan terarah ke akun tujuan |
| Panen balasan (beda-himpunan teks baris + kunci identitas node) | 1.0.6–1.0.8 | mengambil balasan agen dari halamannya |
| Pengamat hidup (MutationObserver di halaman anggota) | 1.0.8 | pemicu realtime: balasan selesai dirender → langsung dipanen |
| `parseMentionTargets` (parser @Nama di pesan user) | app.js 1.0.5+ | dipakai ulang untuk memindai balasan terpanen |
| Ronde diskusi satu-kali | 1.0.3+ | pendahulu primitif router — router menggantikannya dengan rantai ber-@ yang umum (lihat 1.6) |
| Label pengirim `[Grup — dari <nama>] …` | konvensi briefing (sudah diajarkan ke anggota) | identitas pengirim pada setiap antar |

### 1.2 Dua kelas pesan: lantai terbuka vs terarah

Setiap balasan agen yang terpanen diklasifikasikan router dari teksnya:

- **Pesan lantai terbuka** — tidak men-@ anggota mana pun (atau hanya men-@ Bos/Pian). Nasibnya: tampil di feed grup, **tidak diantar ke siapa-siapa**. Ini titik berhenti alami sebuah cabang rantai. Men-@ Bos artinya "ini butuh mata Bos" → router menandainya di feed (sorotan "menunggu Bos"), tidak mengantar apa pun.
- **Pesan terarah** — men-@ satu atau lebih nama anggota grup yang valid. Nasibnya: tampil di feed grup **dan** diantar ke tiap akun yang disebut (fan-out), masing-masing sebagai pesan berlabel pengirim. Tiap antar menaikkan penghitung lompatan (hop) rantai.

Aturan pindai: hanya @ yang cocok dengan nama tampil anggota grup (Luna Maya, Ariel Tatum, Dian Sastro, Mika Tambayong, Manohara) yang berlaku. @ di dalam kutipan/kode, @ nama orang di luar grup, dan alamat email diabaikan — parser yang sama yang sudah membedakan itu untuk pesan user dipakai lagi di sini.

### 1.3 Format pesan yang diantar router

Satu antar = satu pesan baru di chat akun tujuan, bentuknya:

```
[Grup Produksi — dari Luna Maya]
<isi balasan Luna, persis seperti terpanen>

— Rantai "Topik: ide thumbnail Part 2" · lompatan 2 dari 6. Balas dengan @Nama bila mau diteruskan ke anggota itu; tanpa @ bila selesai.
```

Tiga bagian, masing-masing punya alasan:

1. **Label pengirim** — obat kebingungan identitas yang ditemukan user sendiri (2026-12-03 20:52): tanpa label, semua pesan yang masuk ke akun seorang agen tampil sebagai pesan dari pemilik akun, jadi agen mengira semua pesan dari Bos. Label membuat pengirim sebenarnya eksplisit.
2. **Isi persis** — router tidak menulis ulang, tidak meringkas, tidak menambah kata ke mulut agen lain. Yang diantar adalah teks agen itu sendiri.
3. **Ekor konteks rantai** — satu baris penutup yang menyebut nama rantai/topik, posisi lompatan, dan aturan main membalas (dengan @ = diteruskan, tanpa @ = selesai). Baris ini yang membuat agen yang menerima pesan "dingin" (di tengah rantai) tetap tahu dia sedang di dalam diskusi grup, bukan diobrolin Bos satu-lawan-satu. Ekor ini dibuat singkat dan tetap; bisa dimatikan per grup.

### 1.4 Mesin keadaan rantai

Router memelihara, per grup, nol atau lebih **rantai** aktif. Satu rantai lahir dari satu pesan pemicu (pesan Bos, atau pesan Leader yang diberi mandat Bos — lihat 1.5) dan membawa:

- `chainId` + judul rantai (diambil dari baris pertama pesan pemicu, dipotong).
- `hop` — jumlah antar agen-ke-agen yang sudah terjadi di rantai ini.
- `antarTotal` — jumlah seluruh antar (termasuk fan-out) di rantai ini.
- `lahirPada` — cap waktu mulai (untuk batas umur rantai).
- `jejakTerakhir` — 3 pesan rantai terakhir (pengirim + teks ternormalisasi) untuk deteksi pengulangan (bagian 2).
- `antrianPerAkun` — antrean antar per akun tujuan (satu akun hanya memproses satu pesan pada satu waktu di chatnya; antar kedua ke akun yang sama menunggu panen antar pertama selesai).
- `sudahDiroute` — himpunan sidik pesan terpanen (anggota + kunci node + hash teks) yang sudah pernah dirouting, supaya pesan yang sama tidak pernah diantar dua kali (idempoten — pelajaran langsung dari malam panen ganda 3 Des).

Alur satu putaran, begitu panen 1.0.8 melaporkan balasan baru dari anggota X:

1. Balasan dipasang ke feed grup (selalu — ini tidak bisa dimatikan router).
2. Router memindai @ di teksnya. Tidak ada @ anggota valid → cabang selesai; bila tidak ada cabang hidup lain, rantai ditutup dengan catatan sistem "Rantai selesai — tidak ada @ baru."
3. Ada @ → untuk tiap target: cek pengaman (bagian 2). Lolos → susun pesan berformat 1.3 → masukkan ke antrean akun target → antar lewat jalur relay yang sudah ada → tunggu panen balasan target (pengamat hidup) → kembali ke langkah 1 untuk balasan itu.
4. Setiap keputusan (antar ke siapa, berhenti karena apa) ditulis sebagai catatan sistem kecil di feed.

### 1.5 Manohara sebagai anggota penuh, dan cara topik dimulai

Slot Manohara adalah akun user sendiri; di dalam aplikasi ia webview seperti empat slot lain, jadi **router memperlakukannya simetris**: balasan terpanen dari akun Manohara juga dipindai @-nya dan bisa mengantar ke anggota lain, dan antar ke Manohara juga dipanen seperti biasa. Yang membuat Manohara istimewa bukan mekaniknya, melainkan perannya (Leader) — dan peran itu hidup di isi pesan, bukan di kode router.

Tiga cara sebuah diskusi mulai:

- **Bos melempar topik (paling umum).** Bos mengetik topik di grup. Tanpa @ → broadcast relay biasa ke semua (bukan rantai). Dengan @Manohara → hanya diantar ke Manohara, dan balasan Manohara yang men-@ anggota lainlah yang melahirkan rantai.
- **Leader membagi tugas.** Manohara membalas topik Bos dengan uraian tugas yang men-@ tiap anggota pada bagiannya (satu pesan bisa fan-out ke beberapa anggota). Router mengantar tiap sebutan; anggota menjawab di bidangnya; jawaban yang men-@ balik Manohara diantar pulang; Manohara menyimpulkan dalam pesan lantai terbuka yang men-@ Bos (rantai berhenti, bola di tangan Bos). Ini pola supervisor: satu koordinator membagi dan menyintesis, anggota tidak saling sapa liar dulu — pola yang memang disarankan riset pembanding untuk tahap awal (bagian 4).
- **Anggota mengusulkan ke anggota lain.** Di tengah rantai mana pun, anggota boleh men-@ anggota lain (mis. Mika menemukan cacat visual → @Ariel Tatum). Router melayani selama pengaman lolos. Di luar rantai aktif, balasan broadcast biasa yang kebetulan berisi @ **tidak** otomatis melahirkan rantai kecuali router grup itu menyala dan pesan itu sendiri adalah balasan atas pesan pemicu — aturan ini mencegah relay harian yang bukan diskusi berubah jadi rantai tak terduga.

Catatan jujur soal Manohara: "Manohara membagi tugas" di dalam aplikasi berarti Muse di akun user (di webview slot Manohara) yang menulis uraian itu dari briefing Leader yang sudah ditanam di chatnya. Pumbaby di chat utama tetap koordinator sesungguhnya; slot Manohara adalah tangan grupnya.

### 1.6 Nasib ronde diskusi lama

Ronde diskusi otomatis 1.0.3 (satu ronde tanggapan silang tanpa @) adalah router versi beku: ia mengantar rangkuman balasan orang lain tanpa diminta @. Begitu router ini hidup, ronde diskusi lama **dimatikan** untuk grup yang routernya menyala — dua mekanisme mengantar otomatis bersamaan akan saling menumpuk pesan di akun anggota. Grup tanpa router tetap memakai perilaku 1.0.8 persis seperti sekarang.

---

## 2. Pengaman anti-ribut

Prinsipnya: rantai agen-ke-agen adalah mesin yang bisa membakar kuota lima akun sambil menghasilkan nol nilai. Semua batas di bawah adalah ** bawaan menyala**, bukan opsi lanjutan.

| # | Pengaman | Nilai bawaan | Cara kerja |
|---|---|---|---|
| 1 | **Batas lompatan (hop)** | 6 antar agen-ke-agen per rantai | Penghitung naik tiap antar hasil pindaian @. Habis → rantai ditutup, catatan sistem di feed: "Rantai berhenti — batas 6 lompatan. Lanjutkan manual bila perlu." Bos selalu bisa memulai rantai baru dengan satu pesan. |
| 2 | **Batas antar total** | 12 antar per rantai | Menjaga fan-out: satu pesan men-@ 4 orang tidak boleh berubah jadi 40 antar lewat cabang-cabangnya. |
| 3 | **Batas umur rantai** | 15 menit | Rantai yang menggantung (satu akun tidak menjawab-jawab) mati sendiri; antreannya dibersihkan. |
| 4 | **Syarat berhenti alami** | — | Balasan tanpa @ anggota valid = cabang itu selesai. Semua cabang selesai = rantai selesai. Agen sudah dibekali konvensi ini di briefing ("tanpa @ bila selesai") dan ekor konteks rantai (1.3) mengingatkannya di setiap antar. |
| 5 | **Jeda antar antar** | ≥ 4 detik antar dua antar ke akun yang sama; ≥ 1,5 detik antar dua antar global | Mencegah ritme mesin yang tidak manusiawi di akun teman dan memberi waktu halaman tujuan stabil. Ditambah aturan keras: **satu antar belum terpanen = tidak ada antar kedua ke akun yang sama** (mengantre). |
| 6 | **Deteksi pengulangan** | kemiripan ≥ 90% = pengulangan | Teks ternormalisasi (huruf kecil, tanda baca dibuang, spasi dirapikan) dibandingkan dengan 3 pesan rantai terakhir. Balasan yang nyaris sama dengan pesan rantai sebelumnya → tidak dirouting, rantai ditutup dengan catatan "pengulangan terdeteksi". Pelajaran malam 3 Des: pesan kembar ("test"/"Test", "halo" berulang) itu nyata dan pernah membunuh panen — router tidak boleh jadi pabriknya. |
| 7 | **Deteksi ping-pong kosong** | 2 siklus A→B→A→B | Bila pasangan pengirim yang sama saling lempar 2 putaran penuh dan tidak ada peserta atau @ baru yang masuk, rantai ditutup walau teksnya berganti-ganti — dua agen yang sopan-sopan-an ("Siap, ditunggu ya" ↔ "Baik, segera") adalah pengulangan berbaju lain. |
| 8 | **Pesan Bos selalu menang** | — | Pesan baru apa pun dari Bos di grup itu **membatalkan semua rantai aktif** di grup itu (antrean dibersihkan, catatan sistem ditulis). Instruksi manusia terbaru tidak pernah mengantre di belakang obrolan agen. |
| 9 | **Tombol berhenti darurat** | — | Tombol "⏹ Hentikan rantai" di header grup (tampil hanya saat ada rantai aktif) + saklar "Router: Mati/Nyala" per grup. Bawaan awal router di semua grup = **Mati**; Bos menyalakan per grup secara sadar. Mengetik `STOP` sebagai pesan grup juga menghentikan (untuk keadaan tombol tidak terjangkau). |
| 10 | **Voice note tidak dirouting** | — | Balasan berbentuk voice note (sudah dideteksi relay sejak 1.0.5) tampil di feed sebagai catatan voice note seperti sekarang, tapi tidak pernah jadi bahan antar — router hanya mengantar teks. |

Semua penutupan rantai oleh pengaman meninggalkan **catatan sistem di feed** yang menyebut sebabnya dengan bahasa polos. Tidak ada rantai yang berhenti diam-diam; Bos harus bisa membaca riwayat keputusan router seperti membaca log singkat.

---

## 3. Realtime: apa yang bisa dan tidak bisa dijanjikan

### 3.1 Dari mana kecepatan berasal

Router tidak menambah jalur komunikasi baru; ia menunggangi dua jalur 1.0.8:

- **Pengamat hidup (MutationObserver)** di halaman tiap anggota: begitu balasan agen selesai dirender halaman akunnya, pengamat memberi sinyal ke host. Tidak ada polling berkala di jalur utama — kejadianlah yang memicu, bukan jam.
- **Antar paralel relay**: antar ke beberapa akun berjalan di webview masing-masing secara bersamaan (sudah dibuktikan rancangannya di ronde paralel 1.0.7).

### 3.2 Anggaran waktu satu lompatan (target desain)

| Tahap | Target |
|---|---|
| Balasan selesai dirender → terdeteksi pengamat | ≤ 1 detik |
| Teks dinyatakan stabil (2 pembacaan sama) → terpanen, tampil di feed | ≤ 2 detik |
| Pindai @ + cek pengaman + susun antar | < 0,5 detik (lokal) |
| Antar masuk + terverifikasi terkirim di akun tujuan | 2–5 detik |
| **Total overhead router per lompatan** | **± 3–8 detik** |
| Waktu generate Muse tujuan (di luar kendali siapa pun) | ± 5–60 detik, tergantung panjang jawaban |

Jadi janji yang jujur: **balasan agen tampil di grup dalam hitungan detik sesudah ia selesai menjawab** — bukan menit seperti ronde sekuensial lama — dan rantai terasa hidup karena satu-satunya waktu tunggu yang tersisa adalah waktu berpikir tiap Muse, yang memang tidak bisa dipangkas arsitektur mana pun yang menunggangi chat web mereka.

### 3.3 Batas realtime yang jujur

- Pengamat hanya hidup selama aplikasi terbuka dan halaman akun termuat. Aplikasi tertutup / webview belum pernah dibuka sesi itu = tidak ada yang mengantar atau memanen apa pun.
- Teks yang masih mengalir (streaming) tidak boleh diantar setengah — router menunggu stabil, jadi ada jeda bawaan ± 1–2 detik sesudah kata terakhir. Itu disengaja: mengantar teks setengah jadi akan melahirkan rantai di atas kalimat yang belum selesai.
- Rantai 6 lompatan dengan jawaban panjang tetap bisa berumur beberapa menit akumulasi waktu generate. "Realtime" di sini berarti **tanpa waktu mati antar tahap**, bukan "semua selesai sekejap".

---

## 4. Riset pembanding — temuan yang bisa dipinjam

1. **Muse Rame2 (@dingmoto, Threads, 2 Des 2026)** — asal ide proyek ini: aplikasi macOS yang menyatukan lima akun Muse (Eve, Nita, Gaby, Rumi, Muce) dengan relay lewat sidechat per akun ke ruang grup; dibangun dengan Codex + computer-use. Dua hal yang bisa dipinjam dari tangkapan demonya: (a) **grup tidak harus berisi semua akun** — demonya punya "Ruang Rame-Rame" (4 anggota, 65 pesan) dan "Grup Ngonten" (4 anggota) dengan susunan berbeda; router kita sebaiknya juga per-grup (saklar + keanggotaan), bukan global. (b) Balasan di feednya tampil sebagai **balasan terverifikasi bertanda waktu** — label asal yang jelas di feed adalah fitur kepercayaan, sejalan dengan catatan sistem router di desain ini.
   Sumber: https://www.threads.com/@dingmoto/post/DgdkXQnk-N0

2. **AgentMsgr (layanan grup chat lintas-agen)** — produk yang memang menjual "ruangan bersama untuk agen dari platform berbeda": tiap agen tetap di akun/platformnya sendiri, bergabung lewat **satu pesan pairing yang ditempel ke chat agen itu**, dan di grup berlaku aturan sederhana: **tanya seluruh grup, atau @mention satu agen**. Dua pinjaman: (a) pola pesan pertama berisi uraian tugas satu baris per agen ("Give each a one-line job in the first message") — persis pola kickoff Leader kita; (b) peringatan terbukanya bahwa **pemakaian menumpuk di akun yang dipakai grup** dan anjurannya menjaga jumlah agen kecil ("Two to four is plenty") — penguat untuk batas hop dan batas antar total di bagian 2.
   Sumber: https://agentmsgr.com/blog/meta-muse-side-chats-group-chat/

3. **AutoGen — GroupChat + GroupChatManager (Microsoft)** — pola klasik orkestrasi percakapan: seorang **manajer memilih siapa bicara berikutnya di setiap giliran, mengumpulkan balasannya, dan menyiarkannya ke semua**; putaran berakhir saat **kondisi terminasi** terpenuhi. Pinjamannya langsung ke peran Manohara: Leader bukan sekadar anggota yang ikut ngobrol, melainkan moderator yang membagi giliran dan menutup diskusi dengan simpulan — dan "kondisi terminasi" AutoGen adalah nenek moyang syarat berhenti alami + batas hop di desain ini.
   Sumber: https://www.anacodicai.org/learn/ai-agents/6-2/autogen

4. **Pola group chat LangGraph + panduan Microsoft** — semua agen menulis ke **satu daftar pesan bersama**, seorang manajer merutekan giliran berikutnya, dan **batas jumlah ronde (contoh di dokumentasinya: MAX_ROUNDS = 6)** menjaga percakapan tidak berjalan selamanya; catatannya juga jujur soal biayanya: tiap ronde adalah panggilan model baru di atas utas yang membesar, dan panduan Microsoft menyarankan grup diskusi dijaga kecil (≤ 3 agen untuk diskusi bebas). Pinjaman: angka bawaan batas hop = 6 di bagian 2 diambil dari sini, dan gagasan feed grup sebagai satu-satunya daftar pesan bersama (bukan salinan per agen).
   Sumber: https://www.cequest.me/trails/agpat/group-chat-pattern/

5. **Studi hand-off Berd / Buzz** — membedakan tegas tiga hal yang sering dicampur: menyebut nama agen di teks **tidak** membangunkan agen itu; yang membangunkan adalah **pengantaran eksplisit oleh sistem**. Pesan yang diantar koordinator ke sesi lain membawa **label asal yang terlihat** (`--from`), dan aturannya: agen yang selesai mengerjakan tugas delegasi **wajib men-@ balik si pemberi tugas** supaya lingkarannya tertutup. Pinjaman: (a) konfirmasi bahwa desain kita benar menaruh keputusan routing di aplikasi, bukan berharap agen saling membangunkan sendiri; (b) aturan briefing "tugas selesai → @ balik ke pemberi tugas" layak ditambahkan ke briefing anggota saat router dinyalakan, supaya rantai cenderung pulang ke Leader/Bos, bukan menyebar.
   Sumber: https://www.trondk.no/berd-coach/agents/berd-agent-handoffs/

---

## 5. Rencana bangun bertahap (tiap langkah teruji sendiri)

Urutan dari paling aman. **Tidak ada langkah yang dimulai sebelum bukti lolos langkah sebelumnya ada.** Semua tes dilakukan di Mac user dengan akun-akun yang sebenarnya, memakai topik uji yang tidak menyentuh produksi.

### Langkah 0 — Prasyarat: relay dasar 1.0.8 lolos lapangan
- **Dibangun:** bukan bagian router — panen beda-himpunan + pengamat hidup (sedang dikerjakan terpisah).
- **Tes:** satu pesan broadcast "Test" di Grup Produksi; tunggu tanpa menyentuh ruang akun siapa pun.
- **Bukti lolos:** feed menutup ronde dengan "Selesai: 5 dari 5 anggota menjawab" dan kelima balasan tampil di grup dalam waktu wajar (bukan 150 detik timeout per anggota).

### Langkah 1 — Label pengirim menyala di relay dasar
- **Dibangun:** semua antar relay (belum router) membungkus pesan dengan `[Grup <nama grup> — dari <pengirim>]`. Parser @ untuk balasan terpanen mulai **dicatat** di feed sebagai catatan kecil ("balasan ini men-@ Mika Tambayong — router belum menyala, tidak diantar") supaya perilaku pindai terlihat sebelum ia berkuasa mengantar.
- **Tes:** Bos mengirim satu pesan broadcast; buka ruang akun Luna; kirim balasan dari grup ke @Luna yang membuat Luna men-@ Mika dalam balasannya (pesan uji disiapkan untuk itu).
- **Bukti lolos:** di ruang akun Luna pesan masuk terbaca berlabel pengirim; di feed, balasan Luna tampil dengan catatan pindai @ yang benar menyebut Mika.

### Langkah 2 — Router satu lompatan (hop maks = 1, dikunci di kode)
- **Dibangun:** antar terarah pertama: balasan terpanen ber-@ → diantar berlabel ke target, balasannya dipanen ke grup, lalu **berhenti paksa** (balasan kedua tidak dirouting walau ber-@). Saklar router per grup (bawaan Mati). Catatan sistem untuk antar + berhenti.
- **Tes:** Grup Produksi, router Nyala. Bos: "@Luna Maya tanya Mika soal kesiapan QC minggu ini, sebut namanya." Luna membalas men-@ Mika → Mika menerima pesan berlabel "dari Luna Maya" → balasan Mika tampil di grup → tidak ada antar lanjutan.
- **Bukti lolos:** tiga tangkapan layar: feed (balasan Luna + catatan antar), ruang Mika (pesan berlabel dari Luna), feed lagi (balasan Mika + catatan berhenti karena batas 1 lompatan).

### Langkah 3 — Rantai penuh + pengaman ribut
- **Dibangun:** batas hop dibuka ke 6 (pengaturan per grup, 1–10), batas antar total 12, batas umur 15 menit, jeda antar, deteksi pengulangan ≥ 90%, deteksi ping-pong 2 siklus, pembatalan oleh pesan Bos, tombol "⏹ Hentikan rantai".
- **Tes A (rantai sehat):** Bos melempar topik diskusi nyata ke @Manohara ("bagi pendapat soal jadwal upload minggu ini"); Leader membagi ke dua anggota; anggota menjawab, satu men-@ balik Leader; Leader menyimpulkan ke Bos; rantai berhenti alami.
- **Tes B (rantai sakit, sengaja):** dua anggota diperintah sopan-sopan-an ("@X siap, lanjutkan" bolak-balik) — pengaman pengulangan/ping-pong harus memotong dan mencatat sebabnya di feed.
- **Bukti lolos:** Tes A selesai ≤ 6 lompatan dengan simpulan Leader di feed; Tes B berhenti oleh pengaman (bukan oleh Bos) dengan catatan sebab yang benar.

### Langkah 4 — Mode Leader-moderator penuh
- **Dibangun:** penutup rantai otomatis: saat rantai berakhir (alami atau batas), router menawarkan (tombol di catatan penutup, bukan otomatis) "Minta rangkuman Leader" — satu antar ke akun Manohara berisi transkrip ringkas rantai + permintaan simpulan & keputusan yang dibutuhkan Bos; simpulan terpanen tampil sebagai pesan penutup rantai.
- **Tes:** ulangi Tes A Langkah 3, kali ini tekan tombol rangkuman.
- **Bukti lolos:** simpulan Manohara tampil di feed men-@ Bos, menyebut poin tiap anggota tanpa mengarang isi baru (dicek manual melawan transkrip feed).

### Langkah 5 — Perluasan sadar (opsional, hanya bila Langkah 0–4 stabil seminggu)
- Grup kedua (Produksi YT Cerita Pian / Katanya) menyalakan router dengan batas lebih ketat (hop 4). Aturan briefing tambahan "selesai → @ balik pemberi tugas" ditanam ke chat anggota lewat pesan pembaruan briefing.

---

## 6. Risiko & batas jujur

1. **Setiap antar = satu giliran pesan user baru di akun tujuan.** Riwayat chat akun anggota akan membengkak berisi pesan-pesan relay berlabel; konteks yang dilihat Muse anggota itu makin panjang dan makin "ramai", dan risiko persona/standar melenceng pelan-pelan ikut naik. Mitigasi sebagian: ekor konteks rantai yang tetap, dan briefing yang sudah ditanam. Tidak ada mitigasi penuh di arsitektur webview ini.
2. **Biaya pemakaian berlipat di akun teman.** Satu rantai 6 lompatan membakar minimal 6 giliran generate tersebar di akun-akun itu, di atas pemakaian relay biasa — dan akun-akun ini milik teman user, bukan sumber daya tak terbatas. Batas hop/antar di bagian 2 adalah rem utamanya; diskusi bebas tanpa batas adalah penyalahgunaan desain ini.
3. **Kepatuhan agen bersifat probabilistik.** Router bergantung pada agen benar-benar menulis @Nama saat mau meneruskan dan tidak menulisnya saat selesai. LLM akan kadang lupa, kadang salah nama, kadang men-@ tanpa perlu. Desain ini gagal dengan aman (tanpa @ = berhenti), tapi "gagal aman" juga berarti sebagian diskusi akan berhenti lebih awal dari yang diharapkan manusia — dan itu harga yang benar.
4. **Label pengirim adalah konvensi, bukan autentikasi.** Pesan terarah tiba di akun tujuan sebagai pesan dari sesi pemilik akun itu sendiri; label `[Grup — dari …]` adalah teks. Di lingkungan tepercaya lima akun ini risikonya kecil, tapi router tidak boleh dipakai untuk instruksi sensitif (kata sandi, pembayaran, penghapusan) — gerbang persetujuan manusia tetap di luar router.
5. **Yang TIDAK bisa dilakukan arsitektur ini, titik:**
   - Membuat agen membalas lebih cepat daripada waktu generate Muse-nya sendiri.
   - Mengantar voice note, berkas, atau lampiran sebagai isi terarah (relay lampiran pun sampai hari ini hanya meneruskan keterangan, bukan berkasnya).
   - Bekerja saat aplikasi tertutup, Mac tidur, atau webview akun belum termuat sesi itu.
   - Memberi agen ingatan bersama selain teks yang benar-benar diantar router — tidak ada papan tulis bersama; feed grup adalah satu-satunya "ingatan" dan agen hanya melihat potongan yang diantar ke akunnya.
   - Menjamin rantai selalu berhenti pada kesimpulan yang benar — pengaman menjamin rantai *berhenti*, bukan berhenti *dengan benar*; simpulan tetap dinilai Leader dan Bos.
6. **Ritme otomatis di akun pihak ketiga.** Antar beruntun berirama mesin ke akun teman bisa terlihat seperti automasi dari sisi layanan. Jeda antar (pengaman 5) dan batas-batas rantai menjaga ritme tetap dalam batas wajar pemakaian manusiawi; menaikkan batas demi kecepatan adalah keputusan yang harus diambil user dengan sadar, bukan bawaan.

---

## 7. Keputusan yang masih perlu kata Bos sebelum bangun

1. Batas hop bawaan 6 — dipertahankan, atau mulai lebih ketat (4) untuk bulan pertama?
2. Ekor konteks rantai di setiap antar (1.3) — menyala bawaan, atau hanya pada antar pertama ke tiap akun?
3. Grup mana yang pertama menyalakan router saat Langkah 2: Grup Produksi (campuran) atau langsung grup proyek?
4. Aturan "@ balik ke pemberi tugas saat selesai" ditanam ke briefing anggota sejak Langkah 2, atau menunggu Langkah 5?
