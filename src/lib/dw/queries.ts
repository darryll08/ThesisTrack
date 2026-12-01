import { Prisma, type PrismaClient } from "@prisma/client";

// Kueri OLAP dashboard koordinator. Semua nilai dari URL masuk sebagai parameter ($queryRaw tagged template).

export const RISIKO = ["RENDAH", "SEDANG", "TINGGI"] as const;
export const STATUS_REVIEW = ["MENUNGGU", "TERVALIDASI", "PERLU_REVISI"] as const;
export const DURASI = ["0-4 bulan", "4-8 bulan", "8-12 bulan", "PERLU_VERIFIKASI"] as const;

export type Level = "kuartal" | "tahun";
export type Filter = {
  tahun: number | null;
  kuartal: number | null;
  prodi: string | null;
  level: Level;
  risiko: string | null;
  review: string | null;
  durasi: string | null;
};
export type PivotRow = { per_key: number; per_label: string; prodi: string; kategori: string; n: number };

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : null);
const pick = <T extends string>(value: string | null, allowed: readonly T[]) => (allowed.includes(value as T) ? (value as T) : null);

export function parseFilter(params: Params): Filter {
  const tahun = Number(one(params.tahun));
  const kuartal = Number(one(params.kuartal));
  const prodi = one(params.prodi);
  return {
    tahun: Number.isInteger(tahun) && tahun >= 2025 && tahun <= 2030 ? tahun : null,
    kuartal: Number.isInteger(kuartal) && kuartal >= 1 && kuartal <= 4 ? kuartal : null,
    prodi: prodi && /^[A-Za-z0-9_-]{1,20}$/.test(prodi) ? prodi : null,
    level: one(params.level) === "tahun" ? "tahun" : "kuartal",
    risiko: pick(one(params.risiko), RISIKO),
    review: pick(one(params.review), STATUS_REVIEW),
    durasi: pick(one(params.durasi), DURASI),
  };
}

/** Slice/dice bersama: alias w = dim_waktu, p = dim_prodi. */
function where(f: Filter, extra: Prisma.Sql[] = []) {
  const parts = [...extra];
  if (f.tahun) parts.push(Prisma.sql`w.tahun = ${f.tahun}`);
  if (f.kuartal) parts.push(Prisma.sql`w.kuartal = ${f.kuartal}`);
  if (f.prodi) parts.push(Prisma.sql`p.kode_prodi = ${f.prodi}`);
  return parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty;
}

/** Roll-up: kuartal (Tahun → Kuartal) atau tahun. */
const periode = (level: Level) =>
  level === "tahun"
    ? { select: Prisma.sql`w.tahun AS per_key, w.tahun::text AS per_label`, group: Prisma.sql`w.tahun` }
    : { select: Prisma.sql`w.kuartal_key AS per_key, w.nama_kuartal AS per_label`, group: Prisma.sql`w.kuartal_key, w.nama_kuartal` };

/** Drill-down ke satu periode sesuai level. */
const periodeEquals = (level: Level, key: number) => (level === "tahun" ? Prisma.sql`w.tahun = ${key}` : Prisma.sql`w.kuartal_key = ${key}`);

export async function filterOptions(dw: PrismaClient) {
  const [tahun, prodi, refresh] = await Promise.all([
    dw.$queryRaw<{ tahun: number }[]>`
      SELECT DISTINCT w.tahun FROM dw_progres.fact_progres_kuartalan f JOIN dw_progres.dim_waktu w USING (kuartal_key)
      UNION SELECT DISTINCT w.tahun FROM dw_bimbingan.fact_bimbingan f JOIN dw_bimbingan.dim_waktu w USING (kuartal_key)
      UNION SELECT DISTINCT w.tahun FROM dw_penyelesaian.fact_penyelesaian f JOIN dw_penyelesaian.dim_waktu w USING (kuartal_key) WHERE w.tahun IS NOT NULL
      ORDER BY 1`,
    dw.$queryRaw<{ kode_prodi: string }[]>`
      SELECT kode_prodi FROM dw_progres.dim_prodi UNION SELECT kode_prodi FROM dw_bimbingan.dim_prodi
      UNION SELECT kode_prodi FROM dw_penyelesaian.dim_prodi ORDER BY 1`,
    dw.$queryRaw<{ run_id: number; trigger: string; finished_at: Date; checks: { nama: string; lulus: boolean; info?: boolean }[] | null }[]>`
      SELECT run_id, trigger, finished_at, checks FROM public.etl_run_log WHERE status = 'SUCCESS' ORDER BY run_id DESC LIMIT 1`,
  ]);
  return { tahun: tahun.map((row) => row.tahun), prodi: prodi.map((row) => row.kode_prodi), refresh: refresh[0] ?? null };
}

// ---------- DW 1: Monitoring Progres dan Risiko (Tabel 3, pertanyaan 2.1 a-d) ----------
export async function progres(dw: PrismaClient, f: Filter) {
  const per = periode(f.level);
  const kategori = f.risiko ? [f.risiko] : [...RISIKO];
  const base = Prisma.sql`FROM dw_progres.fact_progres_kuartalan f
    JOIN dw_progres.dim_waktu w USING (kuartal_key) JOIN dw_progres.dim_prodi p USING (prodi_key)
    JOIN dw_progres.dim_risiko r USING (risiko_key)`;
  const [pivot, ringkas] = await Promise.all([
    dw.$queryRaw<PivotRow[]>`SELECT ${per.select}, p.kode_prodi AS prodi, r.kategori_risiko AS kategori, count(*)::int AS n
      ${base} ${where(f, [Prisma.sql`r.kategori_risiko IN (${Prisma.join(kategori)})`])}
      GROUP BY ${per.group}, p.kode_prodi, r.kategori_risiko ORDER BY 1`,
    dw.$queryRaw<{ per_key: number; per_label: string; aktif: number; tinggi: number; rata_progres: number | null; tanpa_roadmap: number; backfill: number }[]>`
      SELECT ${per.select}, sum(f.flag_ta_aktif)::int AS aktif, sum(f.flag_risiko_tinggi)::int AS tinggi,
        (avg(f.persen_progres) FILTER (WHERE f.flag_ta_aktif = 1))::float8 AS rata_progres,
        count(*) FILTER (WHERE f.flag_memiliki_roadmap = 0)::int AS tanpa_roadmap,
        count(*) FILTER (WHERE f.is_backfill)::int AS backfill
      ${base} ${where(f)} GROUP BY ${per.group} ORDER BY 1`,
  ]);
  return { pivot, kategori, ringkas };
}

export function progresDetail(dw: PrismaClient, f: Filter, perKey: number, prodi: string, kategori: string) {
  return dw.$queryRaw<{ nim: string | null; nama: string; periode: string; persen_progres: number; hari_tanpa_aktivitas: number | null; kategori: string; status: string }[]>`
    SELECT m.nim, m.nama_mahasiswa AS nama, w.nama_kuartal AS periode, f.persen_progres::float8 AS persen_progres,
      f.hari_tanpa_aktivitas, r.kategori_risiko AS kategori, s.nama_status AS status
    FROM dw_progres.fact_progres_kuartalan f
    JOIN dw_progres.dim_waktu w USING (kuartal_key) JOIN dw_progres.dim_prodi p USING (prodi_key)
    JOIN dw_progres.dim_risiko r USING (risiko_key) JOIN dw_progres.dim_mahasiswa m ON m.mahasiswa_key = r.mahasiswa_key
    JOIN dw_progres.dim_status_ta s ON s.status_key = r.status_key
    ${where({ ...f, prodi }, [periodeEquals(f.level, perKey), Prisma.sql`r.kategori_risiko = ${kategori}`])}
    ORDER BY f.hari_tanpa_aktivitas DESC NULLS FIRST, m.nama_mahasiswa LIMIT 200`;
}

// ---------- DW 2: Analisis Bimbingan (Tabel 5, pertanyaan 3.1 a-d) ----------
export async function bimbingan(dw: PrismaClient, f: Filter) {
  const per = periode(f.level);
  const kategori = f.review ? [f.review] : [...STATUS_REVIEW];
  const base = Prisma.sql`FROM dw_bimbingan.fact_bimbingan f
    JOIN dw_bimbingan.dim_waktu w USING (kuartal_key) JOIN dw_bimbingan.dim_prodi p USING (prodi_key)
    JOIN dw_bimbingan.dim_status_review s USING (status_review_key)`;
  const status = Prisma.sql`s.kode_status IN (${Prisma.join(kategori)})`;
  const [pivot, ringkas, dosen] = await Promise.all([
    dw.$queryRaw<PivotRow[]>`SELECT ${per.select}, p.kode_prodi AS prodi, s.kode_status AS kategori, sum(f.jumlah_pengajuan)::int AS n
      ${base} ${where(f, [status])} GROUP BY ${per.group}, p.kode_prodi, s.kode_status ORDER BY 1`,
    dw.$queryRaw<{ per_key: number; per_label: string; pengajuan: number; review: number; revisi: number; jam: number | null }[]>`
      SELECT ${per.select}, sum(f.jumlah_pengajuan)::int AS pengajuan, sum(f.jumlah_review_selesai)::int AS review,
        sum(f.jumlah_perlu_revisi)::int AS revisi, avg(f.jam_respons)::float8 AS jam
      ${base} ${where(f, [status])} GROUP BY ${per.group} ORDER BY 1`,
    dw.$queryRaw<{ nama_dosen: string; nip: string | null; review: number; revisi: number; jam: number | null }[]>`
      SELECT d.nama_dosen, d.nip, sum(f.jumlah_review_selesai)::int AS review, sum(f.jumlah_perlu_revisi)::int AS revisi,
        avg(f.jam_respons)::float8 AS jam
      ${base} JOIN dw_bimbingan.dim_dosen d ON d.dosen_key = s.dosen_key ${where(f, [status])}
      GROUP BY d.dosen_key, d.nama_dosen, d.nip ORDER BY review DESC, d.nama_dosen LIMIT 10`,
  ]);
  return { pivot, kategori, ringkas, dosen };
}

export function bimbinganDetail(dw: PrismaClient, f: Filter, perKey: number, prodi: string, kategori: string) {
  return dw.$queryRaw<{ nim: string | null; nama: string; nama_dosen: string; jumlah: number; jam: number | null }[]>`
    SELECT m.nim, m.nama_mahasiswa AS nama, d.nama_dosen, count(*)::int AS jumlah, avg(f.jam_respons)::float8 AS jam
    FROM dw_bimbingan.fact_bimbingan f
    JOIN dw_bimbingan.dim_waktu w USING (kuartal_key) JOIN dw_bimbingan.dim_prodi p USING (prodi_key)
    JOIN dw_bimbingan.dim_status_review s USING (status_review_key)
    JOIN dw_bimbingan.dim_mahasiswa m ON m.mahasiswa_key = s.mahasiswa_key JOIN dw_bimbingan.dim_dosen d ON d.dosen_key = s.dosen_key
    ${where({ ...f, prodi }, [periodeEquals(f.level, perKey), Prisma.sql`s.kode_status = ${kategori}`])}
    GROUP BY m.nim, m.nama_mahasiswa, d.nama_dosen ORDER BY jumlah DESC, m.nama_mahasiswa LIMIT 200`;
}

// ---------- DW 3: Analisis Penyelesaian (Tabel 7, pertanyaan 4.1 a-d) ----------
export async function penyelesaian(dw: PrismaClient, f: Filter) {
  const per = periode(f.level);
  const kategori = f.durasi ? [f.durasi] : [...DURASI];
  const base = Prisma.sql`FROM dw_penyelesaian.fact_penyelesaian f
    JOIN dw_penyelesaian.dim_waktu w USING (kuartal_key) JOIN dw_penyelesaian.dim_prodi p USING (prodi_key)
    JOIN dw_penyelesaian.dim_kategori_durasi k USING (kategori_key)`;
  const durasi = Prisma.sql`k.kategori_durasi IN (${Prisma.join(kategori)})`;
  const prodiOnly = f.prodi ? Prisma.sql`WHERE p.kode_prodi = ${f.prodi}` : Prisma.empty;
  const [pivot, ringkas, kohort, belum] = await Promise.all([
    dw.$queryRaw<PivotRow[]>`SELECT ${per.select}, p.kode_prodi AS prodi, k.kategori_durasi AS kategori, sum(f.jumlah_selesai)::int AS n
      ${base} ${where(f, [durasi, Prisma.sql`f.kuartal_key <> 0`])} GROUP BY ${per.group}, p.kode_prodi, k.kategori_durasi ORDER BY 1`,
    dw.$queryRaw<{ per_key: number; per_label: string; selesai: number; rata_hari: number | null; rata_bulan: number | null }[]>`
      SELECT ${per.select}, sum(f.jumlah_selesai)::int AS selesai, avg(f.durasi_hari)::float8 AS rata_hari, avg(f.durasi_bulan)::float8 AS rata_bulan
      ${base} ${where(f, [durasi, Prisma.sql`f.kuartal_key <> 0`])} GROUP BY ${per.group} ORDER BY 1`,
    // Kohort = TA yang dimulai pada kuartal yang sama (Laporan 4.1d); tidak dibatasi filter periode selesai.
    dw.$queryRaw<{ kohort: string; total: number; selesai: number }[]>`
      SELECT 'Q' || extract(quarter FROM f.tanggal_mulai) || ' ' || extract(year FROM f.tanggal_mulai) AS kohort,
        count(*)::int AS total, sum(f.jumlah_selesai)::int AS selesai
      FROM dw_penyelesaian.fact_penyelesaian f JOIN dw_penyelesaian.dim_prodi p USING (prodi_key) ${prodiOnly}
      GROUP BY extract(year FROM f.tanggal_mulai), extract(quarter FROM f.tanggal_mulai), 1 ORDER BY extract(year FROM f.tanggal_mulai), extract(quarter FROM f.tanggal_mulai)`,
    dw.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM dw_penyelesaian.fact_penyelesaian f
      JOIN dw_penyelesaian.dim_prodi p USING (prodi_key) WHERE f.kuartal_key = 0 ${f.prodi ? Prisma.sql`AND p.kode_prodi = ${f.prodi}` : Prisma.empty}`,
  ]);
  return { pivot, kategori, ringkas, kohort, belumSelesai: belum[0]?.n ?? 0 };
}

export function penyelesaianDetail(dw: PrismaClient, f: Filter, perKey: number, prodi: string, kategori: string) {
  return dw.$queryRaw<{ nim: string | null; nama: string; tanggal_mulai: Date; tanggal_selesai: Date | null; durasi_hari: number | null; durasi_bulan: number | null }[]>`
    SELECT m.nim, m.nama_mahasiswa AS nama, f.tanggal_mulai, f.tanggal_selesai, f.durasi_hari, f.durasi_bulan::float8 AS durasi_bulan
    FROM dw_penyelesaian.fact_penyelesaian f
    JOIN dw_penyelesaian.dim_waktu w USING (kuartal_key) JOIN dw_penyelesaian.dim_prodi p USING (prodi_key)
    JOIN dw_penyelesaian.dim_kategori_durasi k USING (kategori_key) JOIN dw_penyelesaian.dim_mahasiswa m ON m.mahasiswa_key = p.mahasiswa_key
    ${where({ ...f, prodi }, [periodeEquals(f.level, perKey), Prisma.sql`k.kategori_durasi = ${kategori}`])}
    ORDER BY f.durasi_hari DESC NULLS LAST, m.nama_mahasiswa LIMIT 200`;
}
