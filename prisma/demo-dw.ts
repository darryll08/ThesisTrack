// Data demo untuk Data Warehouse (revisi UAS): dosen asli FTMM per prodi (nama dari ftmm.unair.ac.id, tanpa NIP)
// dan 100 mahasiswa karangan per prodi, angkatan 2020-2023 (25 per angkatan). Deterministik kecuali UUID.
// Nama TSD diambil dari CSV (kolom ,Nama,NIM) bila DEMO_TSD_CSV diisi; angkatan tetap disebar 2020-2023.
// Jalankan: ALLOW_DEMO_DW_SEED=true DEMO_SEED_PASSWORD=... npm run demo:dw  (tambah -- --reset untuk mengganti data demo lama)
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  BimbinganStatus, PengajuanTopikStatus, PenggunaRole, PrismaClient, type Prisma,
  TaMilestoneStatus, TugasAkhirStatus, UjianTaJenis, UjianTaStatus,
} from "@prisma/client";
import { hash } from "bcryptjs";

const prisma = new PrismaClient();
const DAY = 86_400_000;
const EMAIL = "@dwdemo.thesistrack.local";

// LCG sederhana agar hasil selalu sama setiap dijalankan.
let seed = 20261212;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T,>(items: readonly T[]) => items[Math.floor(rand() * items.length)];
const between = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
const dateOnly = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY);
const atHour = (date: Date, hour: number) => new Date(dateOnly(date).getTime() + (hour - 7) * 3_600_000); // jam WIB
const minDate = (a: Date, b: Date) => (a < b ? a : b);

// Semester TTTTS: 1 Ganjil (perkuliahan ~20 Agu - 20 Jan), 2 Genap (~10 Feb - 15 Jul).
const nextKey = (key: number) => (key % 10 === 1 ? key + 1 : (Math.floor(key / 10) + 1) * 10 + 1);
const semStart = (key: number) => key % 10 === 1 ? new Date(Date.UTC(Math.floor(key / 10), 7, 20)) : new Date(Date.UTC(Math.floor(key / 10) + 1, 1, 10));
const semEnd = (key: number) => key % 10 === 1 ? new Date(Date.UTC(Math.floor(key / 10) + 1, 0, 28)) : new Date(Date.UTC(Math.floor(key / 10) + 1, 6, 28));
function keyOf(date: Date) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  return m >= 8 ? y * 10 + 1 : m === 1 ? (y - 1) * 10 + 1 : (y - 1) * 10 + 2;
}

const PRODI = [
  { kode: "TI", nama: "Teknik Industri", nim: "161" },
  { kode: "TE", nama: "Teknik Elektro", nim: "162" },
  { kode: "TRKB", nama: "Teknik Robotika dan Kecerdasan Buatan", nim: "163" },
  { kode: "TSD", nama: "Teknologi Sains Data", nim: "164" },
  { kode: "RN", nama: "Rekayasa Nanoteknologi", nim: "165" },
] as const;

// Sumber: https://ftmm.unair.ac.id/staf-dosen-prodi-*/ (diambil 12 Des 2026).
const DOSEN: Record<string, string[]> = {
  TSD: ["Dr. Dwi Rantini, S.Si.", "Muhammad Noor Fakhruzzaman, S.Kom., M.Sc.", "Ratih Ardiati Ningrum, S.Si., M.Stat.", "Indah Fahmiyah, S.Si., M.Stat.", "Ika Qutsiati Utami, S.Kom., M.Sc., Ph.D", "Mohammad Ghani, S.Si., M.Si., Ph.D.", "Dr. Aziz Fajar, S.Kom., M.Kom.", "Dr. Maryamah, S.Kom", "Dr. Septia Devi Prihastuti Yasmirullah, S.Si", "Ilma Amira Rahmayanti, S.Stat., M.Stat.", "Najma Attaqiya Alya, S.Si.D", "Muhammad Mahdy Yandra, S.Si.D."],
  TE: ["Dr. Agus Mukhlisin, S.T., M.T.", "Prisma Megantoro, S.T., M.Eng.", "Lilik Jamilatul Awalin, S.T., M.T., Ph.D", "Yoga Uta N., S.T., M.T.", "Dr. Rezi Delfianti", "Ir. Harun Ismail, S.T., M.Sc., Ph.D. (Cand.)", "Dini Nur Farida Putri, S.T., M.T.", "Muhammad Syahril Mubarok, S.ST., M.Sc., Ph.D."],
  TI: ["Chandrawati Putri Wulandari, S.T., M.T., MBA., Ph.D.", "Aisyah Dewi Muthi'ah S.T M.T MBA", "Rizky Astari Rahmania, S.T., M.Sc., CSCA", "Gunawan Setia Prihandana, Ph.D", "Dr. Niko Azhari Hidayat, dr., Sp.BTKV.", "Laras Swandayani, S.T., M.T., MBA.", "Muniroh, S.Si, MBA.", "Asri Melati Wijayanti S.T., M.T.", "Auditya Purwandini Sutarto S.T., M.Si., Ph.D.", "Kartika Nur 'Anisa', S.Si., MBA., Ph.D.", "Komang Nickita Sari S.T., M.T.", "Nabila Ramadhaniar, S.T., M.Sc."],
  TRKB: ["Ir. Asif Ali Zamzami, S.ST., M.Sc., Ph.D., IPM.", "Amila Sofiah, S.T., M.T.", "Rodik Wahyu Indrawan, S.ST., M.Tr.T.", "Rizki Putra Prastio, S.Si, M.T.", "Muhammad Aldo Setiawan, S.Si., M.Sc (Eng).", "Yutika Amelia Effendi, S.Kom., M.Kom., Ph.D.", "Sylmina Dalily Alkaff, S.T, M.Sc.", "Ali Ikhsanul Qauli, S.Si., M.Eng, Ph.D.", "Dr. Eng. Ananta Adhi Wardana"],
  RN: ["Mirza Ardella Saputra, S.Si., M.Sc., Ph.D", "Prastika Krisma Jiwanti, S.Si., MSc.Eng., Ph.D", "Tahta Amrillah, S.Si., M.Sc., Ph.D", "Ilma Amalina, S.Si., M.Si., Ph.D.", "Fadjar Mulya, Ph.D", "Dr. Raden Joko Kuncoroningrat Susilo, S.Si., M.Si.", "Dr. Suhailah, S.Si., M.Si.", "Jefferson Caesario dr., M. Imun.", "Rifda Tarimi Octavia, S.Farm., apt., M.Farm.", "Diva Meisya Maulina Dewi, S.T", "Brasstira Yuva Wardhana, S.T"],
};

// Potongan nama Indonesia; satu nama mahasiswa = gabungan 2-5 kata.
const DEPAN = ["Muhammad", "Ahmad", "Putri", "Dewi", "Rizky", "Aditya", "Nabila", "Siti", "Bagus", "Ayu", "Dimas", "Fitri", "Galih", "Intan", "Yoga", "Ratna", "Fajar", "Anisa", "Bima", "Citra", "Dian", "Eka", "Farhan", "Gita", "Hana", "Ilham", "Jihan", "Kevin", "Laras", "Maulana", "Nadia", "Oktavia", "Pandu", "Rahma", "Sekar", "Taufik", "Vina", "Wahyu", "Yusuf", "Zahra", "Alya", "Bayu", "Cahya", "Danu", "Elsa", "Firman", "Gilang", "Hafiz", "Indah", "Kartika", "Lutfi", "Mega", "Naufal", "Raka", "Salsabila", "Tiara", "Umar", "Wulan", "Yasmin", "Arif", "Novia", "Reza", "Shinta", "Teguh", "Agnes", "Michael", "Christian", "Yohana", "Komang", "Made", "Ketut", "Nyoman", "Gede", "Ni", "I"];
const TENGAH = ["Nur", "Dwi", "Tri", "Putra", "Putri", "Adi", "Sri", "Eka", "Ayu", "Bayu", "Rahmat", "Indra", "Sari", "Wahyu", "Agung", "Dewi", "Bagas", "Febri", "Kurnia", "Maharani", "Permata", "Arya", "Rizki", "Aulia", "Dwi", "Cahyani", "Pratama", "Wijaya", "Ananda", "Nanda", "Laksmi", "Fauzan", "Hidayat", "Lestari", "Ramadhan", "Septian", "Oktaviani", "Kusuma", "Novita", "Purnama"];
const BELAKANG = ["Pratama", "Saputra", "Wijaya", "Santoso", "Hidayat", "Kusuma", "Setiawan", "Nugroho", "Rahmawati", "Lestari", "Wulandari", "Ramadhani", "Firmansyah", "Anggraini", "Kurniawan", "Susanto", "Hakim", "Maharani", "Permana", "Siregar", "Nasution", "Simanjuntak", "Harahap", "Lubis", "Sinaga", "Pohan", "Tanjung", "Chaniago", "Sembiring", "Ginting", "Tarigan", "Situmorang", "Halim", "Gunawan", "Tanoto", "Salim", "Prasetyo", "Utomo", "Wibowo", "Handoko", "Suryadi", "Purnomo", "Hartono", "Iskandar", "Syahputra", "Fadillah", "Rahman", "Abdullah", "Effendi", "Sulistyo", "Prakoso", "Darmawan", "Adiputra", "Mahendra", "Wardhana", "Sari", "Astuti", "Puspitasari", "Novitasari", "Febriani"];

const usedNames = new Set<string>();
function namaMahasiswa() {
  for (;;) {
    const words = between(2, 5);
    const parts = [pick(DEPAN)];
    for (let i = 1; i < words - 1; i++) parts.push(pick(TENGAH));
    parts.push(pick(BELAKANG));
    const nama = parts.filter((w, i) => w !== parts[i - 1]).join(" ");
    if (nama.split(" ").length >= 2 && !usedNames.has(nama)) {
      usedNames.add(nama);
      return nama;
    }
  }
}

const JUDUL: Record<string, string[]> = {
  TSD: ["Prediksi Churn Pelanggan dengan Gradient Boosting", "Analisis Sentimen Ulasan Aplikasi Transportasi Daring", "Klasterisasi Pola Konsumsi Listrik Rumah Tangga", "Peramalan Harga Cabai di Jawa Timur dengan LSTM", "Deteksi Anomali Transaksi Keuangan Mikro", "Pemodelan Spasial Kasus DBD di Surabaya"],
  TI: ["Optimasi Rute Distribusi dengan Algoritma Genetika", "Analisis Beban Kerja Operator Lini Produksi", "Perancangan Tata Letak Gudang Berbasis Simulasi", "Penerapan Lean Manufacturing pada UMKM Sepatu", "Penilaian Risiko Rantai Pasok Industri Farmasi", "Perencanaan Persediaan Bahan Baku dengan Model Probabilistik"],
  TRKB: ["Navigasi Robot Bergerak dengan SLAM Visual", "Pengenalan Gestur Tangan untuk Kendali Lengan Robot", "Deteksi Objek Real-Time pada Drone Pemantau", "Kontrol PID Adaptif untuk Robot Penyeimbang", "Sistem Pemilah Sampah Otomatis Berbasis Visi Komputer", "Perencanaan Lintasan Manipulator dengan Reinforcement Learning"],
  TE: ["Sistem Monitoring Panel Surya Berbasis IoT", "Analisis Kualitas Daya pada Jaringan Distribusi Kampus", "Rancang Bangun Inverter Satu Fasa Efisiensi Tinggi", "Prediksi Beban Listrik Harian dengan Jaringan Saraf", "Optimasi Penempatan Kapasitor pada Penyulang 20 kV", "Manajemen Baterai untuk Kendaraan Listrik Ringan"],
  RN: ["Sintesis Nanopartikel Perak untuk Antibakteri", "Karakterisasi Nanokomposit Grafena Oksida", "Elektroda Termodifikasi Nanomaterial untuk Sensor Glukosa", "Nanoemulsi Minyak Atsiri sebagai Penghantar Obat", "Lapisan Tipis TiO2 untuk Fotokatalis Limbah Tekstil", "Nanoselulosa dari Limbah Ampas Tebu"],
};
const TOPIK = ["Diskusi latar belakang", "Review rumusan masalah", "Tinjauan pustaka", "Metodologi penelitian", "Pengumpulan data", "Hasil eksperimen awal", "Analisis hasil", "Revisi bab 4", "Persiapan seminar hasil", "Revisi pasca seminar", "Persiapan sidang", "Finalisasi naskah"];

/** Daftar nama + 4 digit urut NIM dari CSV TSD; file tidak disimpan di repo. */
function mahasiswaCsv(path: string | undefined) {
  if (!path) return [];
  const title = (nama: string) => nama.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (c) => c.toUpperCase());
  return readFileSync(path, "utf8").split(/\r?\n/).slice(1)
    .map((line) => line.split(","))
    .filter((cols) => cols.length >= 3 && /^\d{9,}$/.test(cols[2].trim()) && cols[1].trim())
    .map((cols) => ({ nama: title(cols[1].trim()), urut: cols[2].trim().slice(-4) }));
}

async function chunks<T>(rows: T[], insert: (batch: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 1000) await insert(rows.slice(i, i + 1000));
}

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    throw new Error("Seed demo DW ditolak pada environment production.");
  }
  if (process.env.ALLOW_DEMO_DW_SEED !== "true") throw new Error('Seed demo DW memerlukan ALLOW_DEMO_DW_SEED="true".');
  const password = process.env.DEMO_SEED_PASSWORD;
  if (!password?.trim()) throw new Error("Seed demo DW memerlukan DEMO_SEED_PASSWORD.");
  if (await prisma.pengguna.count({ where: { email: { endsWith: EMAIL } } })) {
    if (!process.argv.includes("--reset")) {
      console.log("Data demo DW sudah ada. Pakai --reset untuk menggantinya.");
      return;
    }
    // Hanya menghapus data milik akun demo (@dwdemo...), urut dari tabel anak ke induk.
    const demo = { email: { endsWith: EMAIL } };
    const ta = { tugasAkhir: { mahasiswa: demo } };
    await prisma.$transaction([
      prisma.bimbingan.deleteMany({ where: { pembimbing: ta } }),
      prisma.ujianTa.deleteMany({ where: ta }),
      prisma.dokumen.deleteMany({ where: ta }),
      prisma.taMilestone.deleteMany({ where: ta }),
      prisma.pembimbing.deleteMany({ where: ta }),
      prisma.pengajuanTopik.deleteMany({ where: ta }),
      prisma.tindakLanjut.deleteMany({ where: ta }),
      prisma.tugasAkhir.deleteMany({ where: { mahasiswa: demo } }),
      prisma.pengguna.deleteMany({ where: demo }),
    ]);
    console.log("Data demo DW lama dihapus.");
  }

  const passwordHash = await hash(password, 12);
  const now = new Date();
  const today = dateOnly(now);
  const currentKey = keyOf(now);
  const prodi = await Promise.all(PRODI.map(({ kode, nama }) => prisma.prodi.upsert({ where: { kode }, update: {}, create: { kode, nama } })));
  const ruangan = await prisma.ruangan.upsert({
    where: { kode: "FTMM-301" }, update: {},
    create: { kode: "FTMM-301", nama: "Ruang Sidang 301", lokasi: "Gedung FTMM Lantai 3", kapasitas: 20 },
  });

  const users: Prisma.PenggunaCreateManyInput[] = [];
  const dosenByProdi = new Map<string, { id: string; jamDasar: number }[]>();
  prodi.forEach((p) => {
    dosenByProdi.set(p.kode, DOSEN[p.kode].map((nama, i) => {
      const id = randomUUID();
      users.push({ id, nama, email: `dosen.${p.kode.toLowerCase()}${i + 1}${EMAIL}`, passwordHash, role: PenggunaRole.DOSEN, prodiId: p.id, mustChangePassword: false });
      // Tiap dosen punya kecepatan review sendiri agar Performa Dosen bervariasi.
      return { id, jamDasar: pick([4, 8, 12, 24, 36, 48, 72]) };
    }));
  });

  const tsdCsv = mahasiswaCsv(process.env.DEMO_TSD_CSV);
  if (process.env.DEMO_TSD_CSV) console.log(`Nama TSD dari CSV: ${tsdCsv.length} baris (dipakai maksimal 100).`);
  const tas: Prisma.TugasAkhirCreateManyInput[] = [];
  const pengajuan: Prisma.PengajuanTopikCreateManyInput[] = [];
  const pembimbingRows: Prisma.PembimbingCreateManyInput[] = [];
  const milestones: Prisma.TaMilestoneCreateManyInput[] = [];
  const dokumen: Prisma.DokumenCreateManyInput[] = [];
  const bimbingan: Prisma.BimbinganCreateManyInput[] = [];
  const ujian: Prisma.UjianTaCreateManyInput[] = [];
  const summary = { mahasiswa: 0, ta: 0, selesai: 0, bimbingan: 0 };

  for (const p of prodi) {
    const kode = PRODI.find((x) => x.kode === p.kode)!.nim;
    const dosenProdi = dosenByProdi.get(p.kode)!;
    for (const [a, angkatan] of [2020, 2021, 2022, 2023].entries()) {
      for (let urut = 1; urut <= 25; urut++) {
        const mahasiswaId = randomUUID();
        const asli = p.kode === "TSD" ? tsdCsv[a * 25 + urut - 1] : undefined;
        const nama = asli?.nama ?? namaMahasiswa();
        const nim = `${kode}${String(angkatan).slice(2)}${asli?.urut ?? `${String(1000 + urut).slice(1)}${between(0, 9)}`}`;
        users.push({ id: mahasiswaId, nama, email: `${nim}${EMAIL}`, passwordHash, role: PenggunaRole.MAHASISWA, nimNip: nim, prodiId: p.id, mustChangePassword: false });
        summary.mahasiswa++;

        // TA normalnya mulai semester 7 (Ganjil angkatan+3); sebagian terlambat satu semester.
        const startKey = rand() < 0.8 ? (angkatan + 3) * 10 + 1 : (angkatan + 3) * 10 + 2;
        const judul = pick(JUDUL[p.kode]);
        if (startKey > currentKey) {
          if (rand() < 0.5) continue; // belum mengajukan TA
          const createdAt = atHour(addDays(today, -between(3, 40)), 10);
          const id = randomUUID();
          tas.push({ id, mahasiswaId, status: TugasAkhirStatus.DRAFT, createdAt });
          pengajuan.push({ tugasAkhirId: id, judul, submittedAt: addDays(createdAt, 1), status: PengajuanTopikStatus.MENUNGGU });
          summary.ta++;
          continue;
        }

        const roll = rand();
        const target = roll < 0.02 ? 0 : roll < 0.38 ? 1 : roll < 0.72 ? 2 : roll < 0.88 ? 3 : roll < 0.96 ? 4 : 6; // 0 = dibatalkan
        const tanggalMulai = dateOnly(addDays(semStart(startKey), between(0, 35)));
        const createdAt = atHour(addDays(tanggalMulai, -between(14, 30)), 9);
        let endKey = startKey;
        for (let s = 1; s < Math.max(1, target); s++) endKey = nextKey(endKey);
        let tanggalSelesai: Date | null = null;
        if (target > 0 && endKey <= currentKey) {
          const selesai = dateOnly(addDays(semStart(endKey), between(80, 150)));
          if (selesai <= addDays(today, -1) && selesai > addDays(tanggalMulai, 60)) tanggalSelesai = selesai;
        }
        const status = target === 0 ? TugasAkhirStatus.CANCELLED : tanggalSelesai ? TugasAkhirStatus.COMPLETED : TugasAkhirStatus.ACTIVE;
        // TA aktif: aktivitas terakhir dibuat bervariasi agar risiko rendah/sedang/tinggi semua muncul.
        const lastActivity = tanggalSelesai ?? (status === "ACTIVE" ? addDays(today, -pick([1, 3, 6, 10, 16, 22, 35, 60])) : minDate(semEnd(startKey), today));

        const taId = randomUUID();
        tas.push({ id: taId, mahasiswaId, status, createdAt, tanggalMulai, tanggalSelesai, judulFinal: judul });
        pengajuan.push({ tugasAkhirId: taId, judul, submittedAt: addDays(createdAt, 1), status: PengajuanTopikStatus.DISETUJUI, decidedAt: atHour(tanggalMulai, 10) });
        summary.ta++;
        if (status === "COMPLETED") summary.selesai++;

        const [d1, d2] = [...dosenProdi].sort(() => rand() - 0.5);
        const pembimbing = [d1, d2].map((d, index) => {
          const id = randomUUID();
          pembimbingRows.push({ id, tugasAkhirId: taId, dosenId: d.id, urutan: index + 1, assignedAt: atHour(addDays(tanggalMulai, -5), 8 + index) });
          return { id, jamDasar: d.jamDasar };
        });

        // Bimbingan per semester yang dilalui; tiap mahasiswa punya tingkat kerajinan sendiri.
        const rajin = pick([[1, 2], [2, 4], [3, 5], [4, 7], [6, 9]] as const);
        let last: Date | null = null;
        for (let key = startKey; key <= currentKey; key = nextKey(key)) {
          const from = key === startKey ? tanggalMulai : semStart(key);
          // Sebagian mahasiswa berhenti bimbingan lebih awal di suatu semester (memunculkan risiko sedang/tinggi).
          const to = minDate(addDays(semEnd(key), -(rand() < 0.3 ? between(20, 60) : between(0, 10))), lastActivity);
          if (to <= from) break;
          const jumlah = between(rajin[0], rajin[1]);
          const span = Math.max(1, Math.floor((to.getTime() - from.getTime()) / DAY));
          for (let b = 1; b <= jumlah; b++) {
            const tanggal = dateOnly(addDays(from, b === jumlah ? span : Math.floor((span * b) / (jumlah + 1))));
            const submittedAt = atHour(tanggal, between(15, 20));
            const pb = rand() < 0.7 ? pembimbing[0] : pembimbing[1];
            const jam = Math.max(1, Math.round(pb.jamDasar * (0.5 + rand())));
            const menunggu = status === "ACTIVE" && submittedAt.getTime() + jam * 3_600_000 > now.getTime();
            const reviewedAt = menunggu ? null : new Date(submittedAt.getTime() + jam * 3_600_000);
            const st = menunggu ? BimbinganStatus.MENUNGGU : rand() < 0.75 ? BimbinganStatus.TERVALIDASI : BimbinganStatus.PERLU_REVISI;
            bimbingan.push({
              pembimbingId: pb.id, tanggal, topik: TOPIK[Math.min(TOPIK.length - 1, bimbingan.length % TOPIK.length)], status: st,
              submittedAt, reviewedAt, revisionItem: st === "PERLU_REVISI" ? "Perbaiki bagian yang dibahas saat bimbingan" : null,
            });
            last = tanggal;
            summary.bimbingan++;
          }
          if (tanggalSelesai && key >= keyOf(tanggalSelesai)) break;
        }

        const end = last ?? lastActivity;
        const span = Math.max(1, Math.floor((end.getTime() - tanggalMulai.getTime()) / DAY));
        const totalMilestone = between(6, 10);
        const progress = status === "COMPLETED" ? 1 : Math.min(0.95, rand());
        for (let m = 1; m <= totalMilestone; m++) {
          const done = m / totalMilestone <= progress;
          milestones.push({
            tugasAkhirId: taId, nama: `Tahap ${m}`, urutan: m, createdAt: atHour(tanggalMulai, 9),
            status: done ? TaMilestoneStatus.SELESAI : TaMilestoneStatus.BELUM,
            completedAt: done ? atHour(addDays(tanggalMulai, Math.floor((span * m) / totalMilestone)), 14) : null,
          });
        }
        for (let d = 1; d <= between(1, 3); d++) {
          dokumen.push({ tugasAkhirId: taId, namaFile: `draft-${d}.pdf`, jenis: "Draft", versi: d, uploadedAt: atHour(addDays(tanggalMulai, Math.floor((span * d) / 4)), 11) });
        }
        if (tanggalSelesai) {
          for (const [jenis, offset] of [[UjianTaJenis.SEMINAR_HASIL, 30], [UjianTaJenis.SIDANG, 7]] as const) {
            const jam = 8 + between(0, 7);
            ujian.push({
              tugasAkhirId: taId, ruanganId: ruangan.id, jenis, status: UjianTaStatus.SELESAI, tanggal: addDays(tanggalSelesai, -offset),
              jamMulai: new Date(`1970-01-01T${String(jam).padStart(2, "0")}:00:00Z`),
              jamSelesai: new Date(`1970-01-01T${String(jam + 1).padStart(2, "0")}:00:00Z`),
            });
          }
        }
      }
    }
  }

  await chunks(users, (data) => prisma.pengguna.createMany({ data }));
  await chunks(tas, (data) => prisma.tugasAkhir.createMany({ data }));
  await chunks(pengajuan, (data) => prisma.pengajuanTopik.createMany({ data }));
  await chunks(pembimbingRows, (data) => prisma.pembimbing.createMany({ data }));
  await chunks(milestones, (data) => prisma.taMilestone.createMany({ data }));
  await chunks(dokumen, (data) => prisma.dokumen.createMany({ data }));
  await chunks(bimbingan, (data) => prisma.bimbingan.createMany({ data }));
  await chunks(ujian, (data) => prisma.ujianTa.createMany({ data }));
  const dosenTotal = [...dosenByProdi.values()].reduce((sum, list) => sum + list.length, 0);
  console.log(`Data demo DW dibuat: ${summary.mahasiswa} mahasiswa, ${summary.ta} TA (${summary.selesai} selesai), ${summary.bimbingan} bimbingan, ${dosenTotal} dosen, ${prodi.length} prodi.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Seed demo DW gagal.");
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
