'use strict';
/*
 * Penyimpanan lokal Muse Productive.
 * Modul ini murni Node (fs/path saja) supaya bisa diuji tanpa Electron.
 * Proses utama (main.js) memakainya dengan folder userData aplikasi,
 * dan seluruh data (anggota, grup, pesan, kalibrasi) disimpan sebagai
 * satu file JSON di perangkat pengguna: muse-productive-data.json
 *
 * CATATAN PENTING: yang disimpan di sini HANYA data aplikasi (nama tampil,
 * peran, riwayat grup, selector kalibrasi). Kata sandi akun Muse TIDAK
 * pernah disimpan di file ini — sesi login hidup di partisi browser
 * Electron masing-masing anggota, di perangkat itu sendiri.
 */
const fs = require('fs');
const path = require('path');

const FILE_NAME = 'muse-productive-data.json';
const DEFAULT_MUSE_URL = 'https://muse.ai/';

function personaText(name, role, angle) {
  return (
    'Halo! Perkenalan dulu: di tim kami, nama kamu ' + name + ' dan peranmu ' + role +
    ' — ' + angle + '. Mulai sekarang jawablah selalu sebagai ' + name +
    ': santai, singkat seperti chat, Bahasa Indonesia. Kalau nanti aku mengirim topik dari grup kami, ' +
    'tanggapi dari sudut pandang peranmu itu.'
  );
}

function defaultData() {
  const now = Date.now();
  const members = [
    {
      id: 1, name: 'Luna Maya', role: 'Riset & angka', color: '#e4572e',
      persona: personaText('Luna Maya', 'Riset & angka', 'kamu yang pegang data, angka, riset, dan bukti terukur'),
      personaSent: false
    },
    {
      id: 2, name: 'Ariel Tatum', role: 'Visual & dunia 3D', color: '#0e7c86',
      persona: personaText('Ariel Tatum', 'Visual & dunia 3D', 'kamu yang mengurus gambar, dunia 3D, tokoh, dan kamera'),
      personaSent: false
    },
    {
      id: 3, name: 'Wulan Guritno', role: 'Suara & narasi', color: '#d9930d',
      persona: personaText('Wulan Guritno', 'Suara & narasi', 'kamu yang mengurus narasi, pelafalan, efek suara, dan backsound'),
      personaSent: false
    },
    {
      id: 4, name: 'Mika Tambayong', role: 'QC / tukang cek', color: '#7c4d9e',
      persona: personaText('Mika Tambayong', 'QC / tukang cek', 'kamu yang memeriksa semua hasil kerja dan tidak gampang percaya sebelum ada bukti'),
      personaSent: false
    },
    {
      id: 5, name: 'Manohara', role: 'Naskah & cerita', color: '#b83a6e',
      persona: personaText('Manohara', 'Naskah & cerita', 'kamu yang mengurus cerita, hook, dan dialog'),
      personaSent: false
    }
  ];
  members.forEach((m) => { m.photo = null; }); // foto profil pilihan pemilik, data URL atau null

  const bodies = [
    'Halo, aku Luna Maya — di grup ini aku yang pegang riset dan angka 📊 Soal InstaBox aku setuju sih, render lokal kita kemarin tembus 24–44 detik per frame, jadi pindah ke 4 CPU itu langkah terukur, bukan nebak. Dan plate dibuang juga bener: buktinya kemarin tokohnya kerasa tempelan, datanya ngomong hasil akhirnya yang jelek — metode yang nggak lolos uji mata ya dicoret aja.',
    'Halo, aku Ariel Tatum — di sini aku yang ngurusin visual: dunia 3D, tokoh, sama kamera. Soal render pindah ke InstaBox, aku setuju banget, render lokal kemarin bikin frame nunggu kelamaan sampai momentum adegan ilang. Dan plate dibuang itu keputusan paling bener hari ini — tokoh tempelan tanpa bayangan jatuh dan nggak kena cahaya adegan itu langsung ketahuan mata, sekarang tokoh wajib napak, kena terang-gelap dunianya, baru kerasa hidup.',
    'Halo, aku Wulan Guritno — urusan suara di sini: narasi, pelafalan, SFX, sama backsound. Soal render pindah ke InstaBox, dari kupingku sih aman-aman aja, render itu urusan gambar; finishing audio tetap di aku. Plate dibuang juga aku setuju, soalnya tokoh tempelan biasanya sepaket sama bunyi yang nggak nyatu sama adegannya — dan bunyi yang nggak kedengeran jelas di speaker HP bakal tetap kurewelin.',
    'Halo, aku Mika Tambayong — bagian QC di sini, kerjaanku emang nggak gampang percaya sama laporan "udah cepet kok". Render pindah ke InstaBox? Boleh, tapi sebelum aku angguk-angguk, tunjukin dulu angka benchmark-nya: segmen yang sama, lokal berapa detik per frame, InstaBox berapa — tanpa angka itu cuma katanya doang. Soal plate dibuang sih aku setuju seratus persen, tokoh nempel kayak stiker di latar itu emang gagal QC dari awal.',
    'Halo, aku Manohara — di sini aku yang pegang naskah: cerita, hook, sama dialog. Soal render pindah ke InstaBox aku seneng sih, soalnya hook sebagus apa pun bakal mati kalau penonton kelamaan nunggu videonya jadi — ritme cerita itu juga soal ritme produksi. Dan plate dibuang aku dukung penuh: dalam naskah, tokoh yang "nempel" itu kayak karakter yang cuma dibaca namanya doang tanpa pernah beneran masuk ke adegan — penonton langsung kerasa ada yang palsu.'
  ];

  const messages = bodies.map((body, i) => ({
    id: i + 1,
    groupId: 1,
    senderType: 'member',
    memberId: i + 1,
    body,
    round: 1,
    verified: true,
    ts: now - (bodies.length - i) * 60000
  }));

  return {
    version: 1,
    settings: { museUrl: DEFAULT_MUSE_URL },
    owner: { name: 'Pian', role: 'Bos / pemilik', color: '#2f5233', photo: null },
    members,
    groups: [
      {
        id: 1,
        name: 'Grup Produksi',
        topic: 'Render pindah ke InstaBox + metode plate resmi dibuang',
        memberIds: [1, 2, 3, 4, 5]
      }
    ],
    messages,
    calibrations: {}
  };
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, FILE_NAME);
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.members) || !Array.isArray(data.messages)) {
        throw new Error('struktur data tidak dikenal');
      }
      return data;
    } catch (err) {
      const data = defaultData();
      this.save(data);
      return data;
    }
  }

  save(data) {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  /*
   * Kamera diagnostik (1.0.8): menulis berkas teks diagnostik ke
   * folder data aplikasi yang sama dengan file data utama (mis.
   * panen-gagal-<anggota>-<timestamp>.txt dari app.js). Nama berkas
   * DISANITASI ke basename polos — tidak ada jalur relatif yang bisa
   * keluar dari folder data. Mengembalikan path lengkap, atau
   * melempar; pemanggil (main.js) yang menelan errornya.
   */
  writeDiag(name, content) {
    const safe = path.basename(String(name == null ? '' : name)).replace(/[^\w.\-]+/g, '-');
    if (!safe || safe === '.' || safe === '..') throw new Error('nama berkas diagnostik tidak valid');
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, safe);
    fs.writeFileSync(file, String(content == null ? '' : content), 'utf8');
    return file;
  }

  nextMessageId(data) {
    return data.messages.reduce((max, m) => Math.max(max, m.id || 0), 0) + 1;
  }

  addMessage(data, msg) {
    const full = Object.assign(
      { verified: false, round: 1, ts: Date.now() },
      msg,
      { id: this.nextMessageId(data) }
    );
    data.messages.push(full);
    return full;
  }
}

module.exports = { Store, defaultData, FILE_NAME, DEFAULT_MUSE_URL };
