// Data demo untuk Data Warehouse: ±36 tugas akhir di 3 prodi dengan tanggal tersebar 2025-2026,
// supaya laporan OLAP (Tabel 3, 5, 7) punya isi. Deterministik dan hanya untuk database non-production.
// Jalankan: ALLOW_DEMO_DW_SEED=true DEMO_SEED_PASSWORD=... npm run demo:dw
import {
  BimbinganStatus, PengajuanTopikStatus, PenggunaRole, PrismaClient,
  TaMilestoneStatus, TugasAkhirStatus, UjianTaJenis, UjianTaStatus,
} from "@prisma/client";
import { hash } from "bcryptjs";

const prisma = new PrismaClient();
const DAY = 86_400_000;
const EMAIL = "@dwdemo.thesistrack.local";

// LCG sederhana agar hasil selalu sama setiap dijalankan.
let seed = 20261;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T,>(items: T[]) => items[Math.floor(rand() * items.length)];
const between = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
const dateOnly = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY);
const atHour = (date: Date, hour: number) => new Date(dateOnly(date).getTime() + (hour - 7) * 3_600_000);

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    throw new Error("Seed demo DW ditolak pada environment production.");
  }
  if (process.env.ALLOW_DEMO_DW_SEED !== "true") throw new Error('Seed demo DW memerlukan ALLOW_DEMO_DW_SEED="true".');
  const password = process.env.DEMO_SEED_PASSWORD;
  if (!password?.trim()) throw new Error("Seed demo DW memerlukan DEMO_SEED_PASSWORD.");
  if (await prisma.pengguna.count({ where: { email: { endsWith: EMAIL } } })) {
    console.log("Data demo DW sudah ada, tidak ditambah lagi.");
    return;
  }

  const passwordHash = await hash(password, 12);
  const today = dateOnly(new Date());
  const prodiData = [["TSD", "Teknologi Sains Data"], ["TI", "Teknik Industri"], ["TRKB", "Teknik Robotika dan Kecerdasan Buatan"]];
  const prodi = await Promise.all(prodiData.map(([kode, nama]) =>
    prisma.prodi.upsert({ where: { kode }, update: {}, create: { kode, nama } })));
  const ruangan = await prisma.ruangan.upsert({
    where: { kode: "FTMM-301" }, update: {},
    create: { kode: "FTMM-301", nama: "Ruang Sidang 301", lokasi: "Gedung FTMM Lantai 3", kapasitas: 20 },
  });

  const dosen = [];
  for (let i = 1; i <= 6; i++) {
    dosen.push(await prisma.pengguna.create({ data: {
      nama: `Dr. Dosen Demo ${i}`, email: `dosen${i}${EMAIL}`, passwordHash, role: PenggunaRole.DOSEN,
      nimNip: `19800101201012${String(100 + i)}`, prodiId: prodi[(i - 1) % 3].id, mustChangePassword: false,
    } }));
  }

  const summary = { ta: 0, bimbingan: 0, completed: 0 };
  for (let i = 1; i <= 36; i++) {
    const p = prodi[i % 6 < 3 ? 0 : i % 6 < 5 ? 1 : 2]; // TSD : TI : TRKB = 3 : 2 : 1
    const mahasiswa = await prisma.pengguna.create({ data: {
      nama: `Mahasiswa Demo ${String(i).padStart(2, "0")}`, email: `mhs${i}${EMAIL}`, passwordHash,
      role: PenggunaRole.MAHASISWA, nimNip: `1642990${String(i).padStart(2, "0")}`, prodiId: p.id, mustChangePassword: false,
    } });

    const createdAt = atHour(addDays(new Date(Date.UTC(2025, 0, 6)), between(0, 560)), 9);
    const roll = rand();
    const draft = roll < 0.08 || addDays(createdAt, 20) > today;
    const cancelled = !draft && roll < 0.11;
    const tanggalMulai = draft ? null : dateOnly(addDays(createdAt, between(10, 25)));
    let tanggalSelesai: Date | null = null;
    if (tanggalMulai && !cancelled && rand() < 0.7) {
      const selesai = addDays(tanggalMulai, pick([between(60, 120), between(125, 240), between(245, 360), between(370, 400)]));
      if (selesai < today) tanggalSelesai = dateOnly(selesai);
    }
    const status = draft ? TugasAkhirStatus.DRAFT : cancelled ? TugasAkhirStatus.CANCELLED
      : tanggalSelesai ? TugasAkhirStatus.COMPLETED : TugasAkhirStatus.ACTIVE;
    // Aktivitas terakhir TA aktif dibuat bervariasi agar risiko RENDAH/SEDANG/TINGGI semua muncul.
    const activityEnd = tanggalSelesai ?? (status === "ACTIVE" ? addDays(today, -pick([2, 5, 9, 18, 24, 40, 70])) : today);

    const ta = await prisma.tugasAkhir.create({ data: {
      mahasiswaId: mahasiswa.id, status, createdAt, tanggalMulai, tanggalSelesai,
      judulFinal: tanggalMulai ? `Analisis Demo ${p.kode} ${i}` : null,
    } });
    summary.ta++;
    if (status === "COMPLETED") summary.completed++;
    await prisma.pengajuanTopik.create({ data: {
      tugasAkhirId: ta.id, judul: `Analisis Demo ${p.kode} ${i}`, submittedAt: addDays(createdAt, 1),
      status: tanggalMulai ? PengajuanTopikStatus.DISETUJUI : PengajuanTopikStatus.MENUNGGU,
      decidedAt: tanggalMulai ? atHour(tanggalMulai, 10) : null,
    } });
    if (!tanggalMulai) continue;

    const d1 = dosen[(i * 2) % 6];
    const d2 = dosen[(i * 2 + 1) % 6];
    const pembimbing = await Promise.all([d1, d2].map((d, index) => prisma.pembimbing.create({ data: {
      tugasAkhirId: ta.id, dosenId: d.id, urutan: index + 1, assignedAt: atHour(addDays(createdAt, 5), 8),
    } })));

    const span = Math.max(1, Math.floor((activityEnd.getTime() - tanggalMulai.getTime()) / DAY));
    const totalMilestone = between(6, 10);
    const progress = status === "COMPLETED" ? 1 : rand();
    for (let m = 1; m <= totalMilestone; m++) {
      const done = m / totalMilestone <= progress;
      await prisma.taMilestone.create({ data: {
        tugasAkhirId: ta.id, nama: `Tahap ${m}`, urutan: m, createdAt: atHour(tanggalMulai, 9),
        status: done ? TaMilestoneStatus.SELESAI : TaMilestoneStatus.BELUM,
        completedAt: done ? atHour(addDays(tanggalMulai, Math.floor((span * m) / totalMilestone)), 15) : null,
      } });
    }

    for (let d = 0; d < between(1, 3); d++) {
      await prisma.dokumen.create({ data: {
        tugasAkhirId: ta.id, namaFile: `draft-${d + 1}.pdf`, jenis: "Draft", versi: d + 1,
        uploadedAt: atHour(addDays(tanggalMulai, Math.floor((span * (d + 1)) / 3)), 11),
      } });
    }

    const jumlahBimbingan = between(2, 8);
    for (let b = 1; b <= jumlahBimbingan; b++) {
      const submittedAt = atHour(addDays(tanggalMulai, Math.floor((span * b) / jumlahBimbingan)), between(8, 16));
      const lastPending = b === jumlahBimbingan && status === "ACTIVE" && rand() < 0.4;
      const jamRespons = b === jumlahBimbingan ? between(2, 10) : between(2, 96);
      const reviewedAt = lastPending ? null : new Date(Math.min(submittedAt.getTime() + jamRespons * 3_600_000, Date.now()));
      const statusBimbingan = lastPending ? BimbinganStatus.MENUNGGU : rand() < 0.68 ? BimbinganStatus.TERVALIDASI : BimbinganStatus.PERLU_REVISI;
      await prisma.bimbingan.create({ data: {
        pembimbingId: pick(pembimbing).id, tanggal: dateOnly(submittedAt), topik: `Bimbingan ${b}`,
        status: statusBimbingan, submittedAt, reviewedAt,
        revisionItem: statusBimbingan === "PERLU_REVISI" ? "Perbaiki bagian metodologi" : null,
      } });
      summary.bimbingan++;
    }

    if (status === "COMPLETED") {
      for (const [jenis, offset] of [[UjianTaJenis.SEMINAR_HASIL, 30], [UjianTaJenis.SIDANG, 7]] as const) {
        await prisma.ujianTa.create({ data: {
          tugasAkhirId: ta.id, ruanganId: ruangan.id, jenis, status: UjianTaStatus.SELESAI,
          tanggal: addDays(tanggalSelesai!, -offset),
          jamMulai: new Date(`1970-01-01T${String(8 + (i % 8)).padStart(2, "0")}:00:00Z`),
          jamSelesai: new Date(`1970-01-01T${String(9 + (i % 8)).padStart(2, "0")}:00:00Z`),
        } });
      }
    }
  }
  console.log(`Data demo DW dibuat: ${summary.ta} TA (${summary.completed} selesai), ${summary.bimbingan} bimbingan, 6 dosen.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Seed demo DW gagal.");
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
