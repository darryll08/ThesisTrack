import type { TugasAkhirStatus } from "@prisma/client";
import { jakartaCalendarDate } from "../jakarta-date.ts";
import { deriveRisk } from "../phase5.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
export const HARI_PER_BULAN = 365.25 / 12; // 30,44 (Laporan 4.3b)

/** kuartal_key format TTTTK berdasarkan tanggal kalender Jakarta, misalnya 20261. */
export function kuartalKey(instant: Date) {
  const date = jakartaCalendarDate(instant);
  return date.getUTCFullYear() * 10 + Math.floor(date.getUTCMonth() / 3) + 1;
}

/** Tanggal terakhir kuartal (UTC midnight, kalender Jakarta). */
export function akhirKuartal(key: number) {
  const tahun = Math.floor(key / 10);
  const kuartal = key % 10;
  return new Date(Date.UTC(tahun, kuartal * 3, 0));
}

export function kuartalSebelumnya(key: number) {
  const tahun = Math.floor(key / 10);
  const kuartal = key % 10;
  return kuartal === 1 ? (tahun - 1) * 10 + 4 : key - 1;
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

export function durasiBulan(hari: number) {
  return Math.round((hari / HARI_PER_BULAN) * 100) / 100;
}

/** Laporan 4.3c: bawah inklusif, atas eksklusif, 12 bulan inklusif; > 12 bulan ditahan untuk verifikasi. */
export function kategoriDurasi(bulan: number) {
  if (bulan < 4) return "0-4 bulan";
  if (bulan < 8) return "4-8 bulan";
  if (bulan <= 12) return "8-12 bulan";
  return "PERLU_VERIFIKASI";
}

/**
 * Status tugas akhir pada tanggal asOf, direkonstruksi dari tanggal OLTP.
 * Default tim #1: DW1 memuat DRAFT/ACTIVE, dan COMPLETED hanya di kuartal selesainya; CANCELLED dikecualikan.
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
