# Paket Muse Productive — Mac

Paket ini berisi SEMUA yang dibutuhkan agen lain untuk membangun aplikasi
Mac Muse Productive dari awal: skill (buku resep lengkapnya) + kode
proyek aslinya. Keadaan proyek di paket ini = **versi 1.0.34** (10 slot akun,
ikon final, pengatur unduhan browser akun). Konfigurasi build Windows tetap
ikut di `package.json`, sama seperti paket sebelumnya.

## Isi paket

- `skill-mac/SKILL.md` — panduan buat lengkap: kerangka Electron, struktur
  proyek berkas per berkas, mesin relay + Mode Hub, kontrak hub persis,
  kalibrasi, cara bungkus jadi .app + zip, cara pasang, garis dasar versi,
  standar UI, dan daftar cek lapangannya.
- `proyek-mac/` — kode proyek asli: `src/` (main, preload, store, renderer),
  `test/` (13 suite uji), `README.md`, `DESAIN-ROUTER-AGEN.md`, `package.json`
  + `package-lock.json`, ikon. `node_modules` dan hasil bungkus `dist/`
  TIDAK ikut — keduanya dibuat ulang saat pembangunan (`npm install` lalu
  bungkus mengikuti skill).

## Urutan pakai

1. **Baca `skill-mac/SKILL.md` dulu, dari atas sampai bawah.** Jangan mulai
   dari kodenya langsung — semua keputusan dan jebakan ada di skill.
2. Siapkan lingkungan persis seperti di skill (Node + Electron di Mac),
   pasang dependensi dari `proyek-mac/package.json`.
3. Bangun dan uji dari `proyek-mac/` mengikuti langkah di skill; jalankan
   13 suite ujinya sampai lulus semua sebelum membungkus.

## Catatan keamanan — TOKEN HUB TIDAK TERMASUK

Token hub (kredensial untuk menyambung ke server grup Muse Productive)
**sengaja TIDAK dibungkus di paket ini**, dalam bentuk apa pun. Aplikasinya
bisa dibangun penuh tanpa token; untuk menyambungkannya ke hub yang live,
token dimasukkan terpisah dari brankas (Secure Vault) pada saat pemakaian.
Jangan pernah menulis token ke dalam berkas proyek atau skill.
