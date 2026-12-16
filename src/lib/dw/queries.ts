import { Prisma, type PrismaClient } from "@prisma/client";

// Kueri OLAP dashboard koordinator. Semua nilai dari URL masuk sebagai parameter ($queryRaw tagged template).

export const RISIKO = ["RENDAH", "SEDANG", "TINGGI"] as const;
export const FREKUENSI = ["1-2 kali", "3-5 kali", "6+ kali"] as const;
export const DURASI = ["1 semester", "2 semester", "GAGAL", "MASIH_BERJALAN"] as const;

export type Level = "semester" | "tahun";
export type Filter = {
  tahun: number | null;
  semester: number | null;
  prodi: string | null;
  angkatan: number | null;
  level: Level;
  risiko: string | null;
  frekuensi: string | null;
  durasi: string | null;
};
export type PivotRow = { per_key: number; per_label: string; prodi: string; kategori: string; n: number };

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : null);
const pick = <T extends string>(value: string | null, allowed: readonly T[]) => (allowed.includes(value as T) ? (value as T) : null);

export function parseFilter(params: Params): Filter {
  const tahun = Number(one(params.tahun));
  const semester = Number(one(params.semester));
  const prodi = one(params.prodi);
  const angkatan = Number(one(params.angkatan));
  return {
    tahun: Number.isInteger(tahun) && tahun >= 2020 && tahun <= 2030 ? tahun : null,
    semester: semester === 1 || semester === 2 ? semester : null,
    prodi: prodi && /^[A-Za-z0-9_-]{1,20}$/.test(prodi) ? prodi : null,
    angkatan: Number.isInteger(angkatan) && angkatan >= 2015 && angkatan <= 2030 ? angkatan : null,
    level: "semester",
    risiko: pick(one(params.risiko), RISIKO),
    frekuensi: pick(one(params.frekuensi), FREKUENSI),
    durasi: pick(one(params.durasi), DURASI),
  };
}

/** Slice/dice bersama: alias w = dim_waktu, p = dim_prodi, m = dim_mahasiswa. */
function where(f: Filter, extra: Prisma.Sql[] = []) {
  const parts = [...extra];
  if (f.tahun) parts.push(Prisma.sql`w.tahun = ${f.tahun}`);
  if (f.semester) parts.push(Prisma.sql`w.semester = ${f.semester}`);
  if (f.prodi) parts.push(Prisma.sql`p.kode_prodi = ${f.prodi}`);
  if (f.angkatan) parts.push(Prisma.sql`m.angkatan = ${f.angkatan}`);
  return parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty;
}

/** Roll-up: semester (Tahun akademik → Semester) atau tahun akademik. */
const periode = (level: Level) =>
  level === "tahun"
    ? { select: Prisma.sql`w.tahun AS per_key, w.tahun || '/' || (w.tahun + 1) AS per_label`, group: Prisma.sql`w.tahun` }
    : { select: Prisma.sql`w.semester_key AS per_key, w.nama_semester AS per_label`, group: Prisma.sql`w.semester_key, w.nama_semester` };

/** Drill-down ke satu periode sesuai level. */
const periodeEquals = (level: Level, key: number) => (level === "tahun" ? Prisma.sql`w.tahun = ${key}` : Prisma.sql`w.semester_key = ${key}`);

export async function filterOptions(dw: PrismaClient) {
  const [tahun, prodi, angkatan, refresh] = await Promise.all([
    dw.$queryRaw<{ tahun: number }[]>`
      SELECT DISTINCT w.tahun FROM dw_progres.fact_progres_semester f JOIN dw_progres.dim_waktu w USING (semester_key)
      UNION SELECT DISTINCT w.tahun FROM dw_bimbingan.fact_bimbingan f JOIN dw_bimbingan.dim_waktu w USING (semester_key)
      UNION SELECT DISTINCT w.tahun FROM dw_penyelesaian.fact_penyelesaian f JOIN dw_penyelesaian.dim_waktu w USING (semester_key)
      ORDER BY 1`,
    dw.$queryRaw<{ kode_prodi: string }[]>`
      SELECT kode_prodi FROM dw_progres.dim_prodi UNION SELECT kode_prodi FROM dw_bimbingan.dim_prodi
      UNION SELECT kode_prodi FROM dw_penyelesaian.dim_prodi ORDER BY 1`,
    dw.$queryRaw<{ angkatan: number }[]>`
      SELECT angkatan FROM dw_progres.dim_mahasiswa WHERE angkatan IS NOT NULL
      UNION SELECT angkatan FROM dw_penyelesaian.dim_mahasiswa WHERE angkatan IS NOT NULL ORDER BY 1`,
    dw.$queryRaw<{ finished_at: Date }[]>`
      SELECT finished_at FROM public.etl_run_log WHERE status = 'SUCCESS' ORDER BY run_id DESC LIMIT 1`,
  ]);
  return {
    tahun: tahun.map((row) => row.tahun), prodi: prodi.map((row) => row.kode_prodi),
    angkatan: angkatan.map((row) => row.angkatan), refresh: refresh[0] ?? null,
  };
}

// ---------- DW 1: Monitoring Progres dan Risiko ----------
const PROGRES = Prisma.sql`FROM dw_progres.fact_progres_semester f
  JOIN dw_progres.dim_waktu w USING (semester_key) JOIN dw_progres.dim_prodi p USING (prodi_key)
  JOIN dw_progres.dim_risiko r USING (risiko_key) JOIN dw_progres.dim_mahasiswa m ON m.mahasiswa_key = r.mahasiswa_key`;

export async function progres(dw: PrismaClient, f: Filter) {
  const per = periode(f.level);
  const kategori = f.risiko ? [f.risiko] : [...RISIKO];
  const pivot = await dw.$queryRaw<PivotRow[]>`SELECT ${per.select}, p.kode_prodi AS prodi, r.kategori_risiko AS kategori, count(*)::int AS n
    ${PROGRES} ${where(f, [Prisma.sql`r.kategori_risiko IN (${Prisma.join(kategori)})`])}
    GROUP BY ${per.group}, p.kode_prodi, r.kategori_risiko ORDER BY 1`;
  return { pivot, kategori };
}

export function progresDetail(dw: PrismaClient, f: Filter, perKey: number, prodi: string, kategori: string) {
  return dw.$queryRaw<{ nim: string | null; nama: string; angkatan: number | null; periode: string; persen_progres: number; hari_tanpa_aktivitas: number | null; status: string }[]>`
    SELECT m.nim, m.nama_mahasiswa AS nama, m.angkatan, w.nama_semester AS periode, f.persen_progres::float8 AS persen_progres,
      f.hari_tanpa_aktivitas, s.nama_status AS status
    ${PROGRES} JOIN dw_progres.dim_status_ta s ON s.status_key = r.status_key
    ${where({ ...f, prodi }, [periodeEquals(f.level, perKey), Prisma.sql`r.kategori_risiko = ${kategori}`])}
    ORDER BY f.hari_tanpa_aktivitas DESC NULLS FIRST, m.nama_mahasiswa LIMIT 200`;
}

// ---------- DW 2: Intensitas Bimbingan (hanya bimbingan terlaksana) ----------
const BIMBINGAN = Prisma.sql`FROM dw_bimbingan.fact_bimbingan f
  JOIN dw_bimbingan.dim_waktu w USING (semester_key) JOIN dw_bimbingan.dim_prodi p USING (prodi_key)
  JOIN dw_bimbingan.dim_pembimbing pb USING (pembimbing_key) JOIN dw_bimbingan.dim_mahasiswa m ON m.mahasiswa_key = pb.mahasiswa_key`;
const kelompok = (jumlah: Prisma.Sql) =>
  Prisma.sql`CASE WHEN ${jumlah} <= 2 THEN '1-2 kali' WHEN ${jumlah} <= 5 THEN '3-5 kali' ELSE '6+ kali' END`;

export async function bimbingan(dw: PrismaClient, f: Filter) {
  const per = periode(f.level);
  const kategori = f.frekuensi ? [f.frekuensi] : [...FREKUENSI];
  const [pivot, total] = await Promise.all([
    // Banyak bimbingan tiap mahasiswa per periode, lalu dikelompokkan (Distribusi frekuensi).
    dw.$queryRaw<PivotRow[]>`WITH x AS (
        SELECT ${per.select}, p.kode_prodi AS prodi, m.mahasiswa_id, count(*)::int AS jumlah
        ${BIMBINGAN} ${where(f)} GROUP BY ${per.group}, p.kode_prodi, m.mahasiswa_id)
      SELECT per_key, per_label, prodi, ${kelompok(Prisma.sql`jumlah`)} AS kategori, count(*)::int AS n FROM x
      WHERE ${kelompok(Prisma.sql`jumlah`)} IN (${Prisma.join(kategori)})
      GROUP BY per_key, per_label, prodi, 4 ORDER BY 1`,
    dw.$queryRaw<{ per_key: number; per_label: string; prodi: string; n: number }[]>`
      SELECT ${per.select}, p.kode_prodi AS prodi, sum(f.jumlah_bimbingan)::int AS n
      ${BIMBINGAN} ${where(f)} GROUP BY ${per.group}, p.kode_prodi ORDER BY 1, 3`,
  ]);
  return { pivot, kategori, total };
}

export function bimbinganDetail(dw: PrismaClient, f: Filter, perKey: number, prodi: string, kategori: string) {
  return dw.$queryRaw<{ nim: string | null; nama: string; angkatan: number | null; dosen: string; jumlah: number }[]>`
    WITH x AS (
      SELECT m.mahasiswa_id, min(m.nim) AS nim, min(m.nama_mahasiswa) AS nama, min(m.angkatan) AS angkatan,
        string_agg(DISTINCT d.nama_dosen, '; ') AS dosen, count(*)::int AS jumlah
      ${BIMBINGAN} JOIN dw_bimbingan.dim_dosen d ON d.dosen_key = pb.dosen_key
      ${where({ ...f, prodi }, [periodeEquals(f.level, perKey)])} GROUP BY m.mahasiswa_id)
    SELECT nim, nama, angkatan, dosen, jumlah FROM x WHERE ${kelompok(Prisma.sql`jumlah`)} = ${kategori}
    ORDER BY jumlah DESC, nama LIMIT 200`;
}

// ---------- Performa Dosen (dari DW 2) ----------
export function performaDosen(dw: PrismaClient, f: Filter) {
  return dw.$queryRaw<{ nama_dosen: string; prodi: string; mahasiswa: number; bimbingan: number; revisi: number; jam: number | null }[]>`
    SELECT d.nama_dosen, string_agg(DISTINCT p.kode_prodi, ', ') AS prodi, count(DISTINCT m.mahasiswa_id)::int AS mahasiswa, sum(f.jumlah_bimbingan)::int AS bimbingan,
      sum(f.jumlah_perlu_revisi)::int AS revisi, avg(f.jam_respons)::float8 AS jam
    ${BIMBINGAN} JOIN dw_bimbingan.dim_dosen d ON d.dosen_key = pb.dosen_key ${where(f)}
    GROUP BY d.dosen_key, d.nama_dosen ORDER BY bimbingan DESC, d.nama_dosen`;
}

// ---------- DW 3: Lama Penyelesaian (per semester mulai) ----------
const PENYELESAIAN = Prisma.sql`FROM dw_penyelesaian.fact_penyelesaian f
  JOIN dw_penyelesaian.dim_waktu w USING (semester_key) JOIN dw_penyelesaian.dim_prodi p USING (prodi_key)
  JOIN dw_penyelesaian.dim_mahasiswa m ON m.mahasiswa_key = p.mahasiswa_key
  JOIN dw_penyelesaian.dim_kategori_durasi k USING (kategori_key)`;

export async function penyelesaian(dw: PrismaClient, f: Filter) {
  const per = periode(f.level);
  const kategori = f.durasi ? [f.durasi] : [...DURASI];
  const pivot = await dw.$queryRaw<PivotRow[]>`SELECT ${per.select}, p.kode_prodi AS prodi, k.kategori_durasi AS kategori, count(*)::int AS n
    ${PENYELESAIAN} ${where(f, [Prisma.sql`k.kategori_durasi IN (${Prisma.join(kategori)})`])}
    GROUP BY ${per.group}, p.kode_prodi, k.kategori_durasi ORDER BY 1`;
  return { pivot, kategori };
}

export function penyelesaianDetail(dw: PrismaClient, f: Filter, perKey: number, prodi: string, kategori: string) {
  return dw.$queryRaw<{ nim: string | null; nama: string; angkatan: number | null; tanggal_mulai: Date; tanggal_selesai: Date | null; durasi_semester: number }[]>`
    SELECT m.nim, m.nama_mahasiswa AS nama, m.angkatan, f.tanggal_mulai, f.tanggal_selesai, f.durasi_semester
    ${PENYELESAIAN} ${where({ ...f, prodi }, [periodeEquals(f.level, perKey), Prisma.sql`k.kategori_durasi = ${kategori}`])}
    ORDER BY f.durasi_semester DESC, m.nama_mahasiswa LIMIT 200`;
}

/** Pilihan kartu ringkasan dari URL: "semua", "status:selesai", "status:belum", "prodi:TSD", "angkatan:2021" ("-" = tanpa angkatan). */
export function parseRingkasan(value: string | string[] | undefined) {
  const match = one(value)?.match(/^(?:(semua)|(status):(selesai|belum)|(prodi):([A-Za-z0-9_-]{1,20})|(angkatan):(\d{4}|-))$/);
  if (!match) return null;
  const [, semua, status, nilaiStatus, prodi, nilaiProdi, , nilaiAngkatan] = match;
  if (semua) return { jenis: "semua" as const, nilai: "" };
  if (status) return { jenis: "status" as const, nilai: nilaiStatus };
  if (prodi) return { jenis: "prodi" as const, nilai: nilaiProdi };
  return { jenis: "angkatan" as const, nilai: nilaiAngkatan };
}
export type PilihanRingkasan = NonNullable<ReturnType<typeof parseRingkasan>>;

/** Drill-down kartu ringkasan: daftar mahasiswa di balik satu angka, mengikuti filter halaman. */
export function ringkasanDetail(dw: PrismaClient, f: Filter, pilihan: PilihanRingkasan) {
  const { jenis, nilai } = pilihan;
  const extra = jenis === "status" ? [Prisma.sql`f.jumlah_selesai = ${nilai === "selesai" ? 1 : 0}`]
    : jenis === "prodi" ? [Prisma.sql`p.kode_prodi = ${nilai}`]
      : jenis === "angkatan" ? [nilai === "-" ? Prisma.sql`m.angkatan IS NULL` : Prisma.sql`m.angkatan = ${Number(nilai)}`] : [];
  return dw.$queryRaw<{ nim: string | null; nama: string; prodi: string; angkatan: number | null; mulai: string; selesai: number; durasi_semester: number }[]>`
    SELECT m.nim, m.nama_mahasiswa AS nama, p.kode_prodi AS prodi, m.angkatan, w.nama_semester AS mulai, f.jumlah_selesai AS selesai, f.durasi_semester
    ${PENYELESAIAN} ${where(f, extra)} ORDER BY p.kode_prodi, m.angkatan, m.nama_mahasiswa`;
}

/** Kartu ringkasan: semua TA yang sudah dimulai (DW3), per prodi dan angkatan. */
export async function ringkasanTa(dw: PrismaClient, f: Filter) {
  const [total, perProdi, perAngkatan] = await Promise.all([
    dw.$queryRaw<{ total: number; selesai: number }[]>`
      SELECT count(*)::int AS total, coalesce(sum(f.jumlah_selesai), 0)::int AS selesai ${PENYELESAIAN} ${where(f)}`,
    dw.$queryRaw<{ label: string; n: number }[]>`
      SELECT p.kode_prodi AS label, count(*)::int AS n ${PENYELESAIAN} ${where(f)} GROUP BY 1 ORDER BY 2 DESC, 1`,
    dw.$queryRaw<{ label: string; n: number }[]>`
      SELECT coalesce(m.angkatan::text, '-') AS label, count(*)::int AS n ${PENYELESAIAN} ${where(f)} GROUP BY 1 ORDER BY 1`,
  ]);
  return { ...(total[0] ?? { total: 0, selesai: 0 }), perProdi, perAngkatan };
}
