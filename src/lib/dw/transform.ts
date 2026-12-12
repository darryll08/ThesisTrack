import type { TugasAkhirStatus } from "@prisma/client";
import { jakartaCalendarDate } from "../jakarta-date.ts";
import { deriveRisk } from "../phase5.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * semester_key format TTTTS (kalender Jakarta): TTTT = tahun awal tahun akademik,
 * S = 1 Ganjil (Agustus-Januari) atau 2 Genap (Februari-Juli). Contoh: 15 Sep 2025 -> 20251, 10 Mar 2026 -> 20252.
 */
export function semesterKey(instant: Date) {
  const date = jakartaCalendarDate(instant);
  const tahun = date.getUTCFullYear();
  const bulan = date.getUTCMonth() + 1;
  if (bulan >= 8) return tahun * 10 + 1;
  if (bulan === 1) return (tahun - 1) * 10 + 1;
  return (tahun - 1) * 10 + 2;
}

/** Tanggal terakhir semester (UTC midnight): Ganjil 31 Januari, Genap 31 Juli tahun berikutnya. */
export function akhirSemester(key: number) {
  const tahun = Math.floor(key / 10);
  return key % 10 === 1 ? new Date(Date.UTC(tahun + 1, 1, 0)) : new Date(Date.UTC(tahun + 1, 7, 0));
}

export function semesterSebelumnya(key: number) {
  const tahun = Math.floor(key / 10);
  return key % 10 === 1 ? (tahun - 1) * 10 + 2 : tahun * 10 + 1;
}

/** Laporan 2.3c: risiko hanya untuk ACTIVE; status lain dipetakan ke TIDAK_BERLAKU. */
export function kategoriRisiko(status: TugasAkhirStatus, lastActivity: Date | null, asOf: Date) {
  const risk = deriveRisk(status, lastActivity, asOf);
  return risk === "RENDAH" || risk === "SEDANG" || risk === "TINGGI" ? risk : "TIDAK_BERLAKU";
}

export const BATAS_RISIKO = {
  RENDAH: [0, 13],
  SEDANG: [14, 29],
  TINGGI: [30, null],
  TIDAK_BERLAKU: [null, null],
} as const;

export function hariTanpaAktivitas(lastActivity: Date | null, asOf: Date) {
  if (!lastActivity) return null;
  return Math.max(0, Math.floor((asOf.getTime() - lastActivity.getTime()) / DAY_MS));
}

/** Laporan 3.3c: null bila belum di-review; negatif dilempar sebagai error data. */
export function jamRespons(submittedAt: Date, reviewedAt: Date | null) {
  if (!reviewedAt) return null;
  const jam = (reviewedAt.getTime() - submittedAt.getTime()) / 3_600_000;
  if (jam < 0) throw new Error("reviewedAt lebih awal dari submittedAt");
  return Math.round(jam * 100) / 100;
}

export function durasiHari(tanggalMulai: Date, tanggalSelesai: Date) {
  return Math.round((tanggalSelesai.getTime() - tanggalMulai.getTime()) / DAY_MS);
}

/** Jumlah semester yang dilalui, inklusif: mulai dan selesai di semester yang sama = 1. */
export function jumlahSemester(mulaiKey: number, sampaiKey: number) {
  const index = (key: number) => Math.floor(key / 10) * 2 + (key % 10) - 1;
  return Math.max(1, index(sampaiKey) - index(mulaiKey) + 1);
}

/** Revisi dosen: 1 semester, 2 semester, GAGAL (>= 3 semester, selesai atau belum), MASIH_BERJALAN (belum selesai, <= 2 semester). */
export function kategoriDurasi(semester: number, selesai: boolean) {
  if (semester >= 3) return "GAGAL";
  if (!selesai) return "MASIH_BERJALAN";
  return semester === 1 ? "1 semester" : "2 semester";
}

/**
 * Angkatan dari NIM berpola PPPYY#### (3 digit kode fakultas/prodi, 2 digit tahun masuk).
 * shortcut: pola NIM diasumsikan sama untuk semua prodi; sesuaikan bila format NIM asli berbeda.
 */
export function angkatanDariNim(nim: string | null) {
  const match = nim?.match(/^\d{3}(\d{2})\d{3,}$/);
  return match ? 2000 + Number(match[1]) : null;
}

/**
 * Status tugas akhir pada tanggal asOf, direkonstruksi dari tanggal OLTP.
 * Default tim #1: DW1 memuat DRAFT/ACTIVE, dan COMPLETED hanya di semester selesainya; CANCELLED dikecualikan.
 */
export function statusPadaTanggal(
  ta: { status: TugasAkhirStatus; createdAt: Date; tanggalMulai: Date | null; tanggalSelesai: Date | null },
  asOf: Date,
): TugasAkhirStatus | null {
  if (ta.status === "CANCELLED") return null;
  if (ta.tanggalSelesai && ta.tanggalSelesai <= asOf) return "COMPLETED";
  if (ta.tanggalMulai && ta.tanggalMulai <= asOf) return "ACTIVE";
  if (ta.createdAt <= asOf) return "DRAFT";
  return null;
}
