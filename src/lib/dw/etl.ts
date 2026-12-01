import { Prisma, type PrismaClient } from "@prisma/client";
import { jakartaCalendarDate } from "../jakarta-date.ts";
import { deriveRoadmap, latestAcademicActivity } from "../phase5.ts";
import {
  BATAS_RISIKO,
  akhirSemester,
  durasiBulan,
  durasiHari,
  hariTanpaAktivitas,
  jamRespons,
  kategoriDurasi,
  kategoriRisiko,
  semesterKey,
  semesterSebelumnya,
  statusPadaTanggal,
} from "./transform.ts";

type Tx = Prisma.TransactionClient;
type Trigger = "CRON" | "MANUAL" | "BACKFILL";
type Reject = { tabel: string; id: string; alasan: string };
type Check = { nama: string; lulus: boolean; nilai: number | string; info?: boolean };

const S1 = Prisma.raw("dw_progres");
const S2 = Prisma.raw("dw_bimbingan");
const S3 = Prisma.raw("dw_penyelesaian");

const n = (value: unknown) => Number(value ?? 0);

/** Extract (Laporan 6, Tabel 10): hanya kolom yang dibutuhkan; tanpa password, path dokumen, catatan, atau feedback. */
async function extract(oltp: PrismaClient) {
  const person = { select: { id: true, nama: true, nimNip: true, prodi: { select: { id: true, kode: true, nama: true } } } };
  const tugasAkhir = await oltp.tugasAkhir.findMany({
    select: {
      id: true, status: true, createdAt: true, tanggalMulai: true, tanggalSelesai: true,
      mahasiswa: person,
      milestones: { select: { nama: true, urutan: true, status: true, createdAt: true, completedAt: true, updatedAt: true } },
      dokumen: { select: { uploadedAt: true } },
      ujian: { select: { jenis: true, status: true } },
      pembimbing: {
        select: {
          dosen: { select: { id: true, nama: true, nimNip: true } },
          bimbingan: { select: { id: true, status: true, submittedAt: true, reviewedAt: true } },
        },
      },
    },
  });
  return tugasAkhir;
}
type Ta = Awaited<ReturnType<typeof extract>>[number];
type Person = Ta["mahasiswa"];

/** Dimensi bersama: SCD 1/2 mahasiswa, SCD 1/3 prodi, SCD 1 dosen (Laporan 5.2). */
function dimensions(tx: Tx, today: Date) {
  const cache = new Map<string, number>();
  const once = async (key: string, load: () => Promise<number>) => {
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const value = await load();
    cache.set(key, value);
    return value;
  };

  const mahasiswa = (schema: Prisma.Sql, m: Person) =>
    once(`${schema.sql}.m.${m.id}`, async () => {
      const [current] = await tx.$queryRaw<{ mahasiswa_key: number; nim: string | null; nama_mahasiswa: string }[]>`
        SELECT mahasiswa_key, nim, nama_mahasiswa FROM ${schema}.dim_mahasiswa WHERE mahasiswa_id = ${m.id}::uuid AND is_current`;
      if (current && current.nim === m.nimNip) {
        if (current.nama_mahasiswa !== m.nama) {
          await tx.$executeRaw`UPDATE ${schema}.dim_mahasiswa SET nama_mahasiswa = ${m.nama} WHERE mahasiswa_key = ${current.mahasiswa_key}`;
        }
        return current.mahasiswa_key;
      }
      if (current) {
        // Default tim #2: perubahan NIM dicatat sebagai versi baru (SCD Tipe 2).
        await tx.$executeRaw`UPDATE ${schema}.dim_mahasiswa SET is_current = false, berlaku_sampai = ${today} WHERE mahasiswa_key = ${current.mahasiswa_key}`;
      }
      const [row] = await tx.$queryRaw<{ mahasiswa_key: number }[]>`
        INSERT INTO ${schema}.dim_mahasiswa (mahasiswa_id, nim, nama_mahasiswa, berlaku_mulai)
        VALUES (${m.id}::uuid, ${m.nimNip}, ${m.nama}, ${today}) RETURNING mahasiswa_key`;
      return row.mahasiswa_key;
    });

  const prodi = (schema: Prisma.Sql, p: NonNullable<Person["prodi"]>, mahasiswaKey?: number) =>
    once(`${schema.sql}.p.${p.id}.${mahasiswaKey ?? ""}`, async () => {
      const scope = mahasiswaKey === undefined ? Prisma.empty : Prisma.sql`AND mahasiswa_key = ${mahasiswaKey}`;
      const [current] = await tx.$queryRaw<{ prodi_key: number; kode_prodi: string; nama_prodi: string }[]>`
        SELECT prodi_key, kode_prodi, nama_prodi FROM ${schema}.dim_prodi WHERE prodi_id = ${p.id}::uuid ${scope}`;
      if (current) {
        if (current.nama_prodi !== p.nama) {
          await tx.$executeRaw`UPDATE ${schema}.dim_prodi SET nama_prodi_lama = nama_prodi, nama_prodi = ${p.nama}, tanggal_efektif = ${today} WHERE prodi_key = ${current.prodi_key}`;
        }
        if (current.kode_prodi !== p.kode) {
          await tx.$executeRaw`UPDATE ${schema}.dim_prodi SET kode_prodi = ${p.kode} WHERE prodi_key = ${current.prodi_key}`;
        }
        return current.prodi_key;
      }
      const [row] = mahasiswaKey === undefined
        ? await tx.$queryRaw<{ prodi_key: number }[]>`
            INSERT INTO ${schema}.dim_prodi (prodi_id, kode_prodi, nama_prodi) VALUES (${p.id}::uuid, ${p.kode}, ${p.nama}) RETURNING prodi_key`
        : await tx.$queryRaw<{ prodi_key: number }[]>`
            INSERT INTO ${schema}.dim_prodi (prodi_id, mahasiswa_key, kode_prodi, nama_prodi) VALUES (${p.id}::uuid, ${mahasiswaKey}, ${p.kode}, ${p.nama}) RETURNING prodi_key`;
      return row.prodi_key;
    });

  const dosen = (d: { id: string; nama: string; nimNip: string | null }) =>
    once(`dosen.${d.id}`, async () => {
      const [row] = await tx.$queryRaw<{ dosen_key: number }[]>`
        INSERT INTO dw_bimbingan.dim_dosen (dosen_id, nip, nama_dosen) VALUES (${d.id}::uuid, ${d.nimNip}, ${d.nama})
        ON CONFLICT (dosen_id) DO UPDATE SET nip = EXCLUDED.nip, nama_dosen = EXCLUDED.nama_dosen RETURNING dosen_key`;
      return row.dosen_key;
    });

  return { mahasiswa, prodi, dosen };
}

async function lookup(tx: Tx, query: Prisma.Sql) {
  const rows = await tx.$queryRaw<{ k: string; v: number }[]>(query);
  return new Map(rows.map((row) => [row.k, row.v]));
}

async function frozenChecksum(tx: Tx, currentKey: number) {
  const [row] = await tx.$queryRaw<{ c: string | null }[]>`
    SELECT md5(string_agg(f::text, '|' ORDER BY semester_key, tugas_akhir_id)) AS c
    FROM dw_progres.fact_progres_semester f WHERE semester_key < ${currentKey}`;
  return row.c ?? "kosong";
}

/** Snapshot DW1 untuk satu semester. Semester berjalan di-upsert; semester lalu hanya diisi jika belum ada (dibekukan). */
async function loadProgres(
  tx: Tx, dims: ReturnType<typeof dimensions>, statusKey: Map<string, number>, items: Ta[],
  key: number, asOf: Date, backfill: boolean, rejects: Reject[],
) {
  const tanggalSnapshot = jakartaCalendarDate(asOf);
  // Semester berjalan dihitung ulang penuh agar TA yang keluar populasi (mis. CANCELLED) ikut terhapus.
  if (!backfill) await tx.$executeRaw`DELETE FROM dw_progres.fact_progres_semester WHERE semester_key = ${key}`;
  let loaded = 0;
  for (const ta of items) {
    const status = statusPadaTanggal(ta, asOf);
    if (!status) continue;
    if (status === "COMPLETED" && semesterKey(ta.tanggalSelesai!) !== key) continue;
    if (!ta.mahasiswa.prodi) {
      if (!backfill) rejects.push({ tabel: "fact_progres_semester", id: ta.id, alasan: "mahasiswa tanpa prodi" });
      continue;
    }
    const milestones = ta.milestones
      .filter((item) => item.createdAt <= asOf)
      .map((item) => ({
        nama: item.nama,
        urutan: item.urutan,
        status: item.status === "SELESAI" && (item.completedAt ?? item.updatedAt) <= asOf ? ("SELESAI" as const) : ("BELUM" as const),
      }));
    const roadmap = deriveRoadmap(milestones);
    const activity = latestAcademicActivity(
      ta.tanggalMulai && ta.tanggalMulai <= asOf ? ta.tanggalMulai : null,
      ta.dokumen.map((doc) => doc.uploadedAt).filter((at) => at <= asOf),
      ta.pembimbing.flatMap((p) => p.bimbingan)
        .filter((b) => b.submittedAt <= asOf)
        .map((b) => ({ submittedAt: b.submittedAt, reviewedAt: b.reviewedAt && b.reviewedAt <= asOf ? b.reviewedAt : null })),
    );
    const kategori = kategoriRisiko(status, activity, asOf);
    const [bawah, atas] = BATAS_RISIKO[kategori];
    const mahasiswaKey = await dims.mahasiswa(S1, ta.mahasiswa);
    const prodiKey = await dims.prodi(S1, ta.mahasiswa.prodi);
    const [risiko] = await tx.$queryRaw<{ risiko_key: number }[]>`
      INSERT INTO dw_progres.dim_risiko (status_key, mahasiswa_key, kategori_risiko, batas_bawah_hari, batas_atas_hari)
      VALUES (${statusKey.get(status)}, ${mahasiswaKey}, ${kategori}, ${bawah}, ${atas})
      ON CONFLICT (status_key, mahasiswa_key, kategori_risiko) DO UPDATE SET batas_bawah_hari = EXCLUDED.batas_bawah_hari
      RETURNING risiko_key`;
    const values = Prisma.sql`(${key}, ${ta.id}::uuid, ${prodiKey}, ${risiko.risiko_key}, ${tanggalSnapshot}, ${roadmap.total},
      ${roadmap.completed}, ${Math.round((roadmap.percentage ?? 0) * 100) / 100}, ${hariTanpaAktivitas(activity, asOf)},
      ${status === "ACTIVE" ? 1 : 0}, ${kategori === "TINGGI" ? 1 : 0}, ${roadmap.total ? 1 : 0}, ${backfill})`;
    const columns = Prisma.sql`(semester_key, tugas_akhir_id, prodi_key, risiko_key, tanggal_snapshot, jumlah_milestone,
      milestone_selesai, persen_progres, hari_tanpa_aktivitas, flag_ta_aktif, flag_risiko_tinggi, flag_memiliki_roadmap, is_backfill)`;
    loaded += backfill
      ? await tx.$executeRaw`INSERT INTO dw_progres.fact_progres_semester ${columns} VALUES ${values} ON CONFLICT DO NOTHING`
      : await tx.$executeRaw`INSERT INTO dw_progres.fact_progres_semester ${columns} VALUES ${values}
          ON CONFLICT (semester_key, tugas_akhir_id) DO UPDATE SET prodi_key = EXCLUDED.prodi_key, risiko_key = EXCLUDED.risiko_key,
          tanggal_snapshot = EXCLUDED.tanggal_snapshot, jumlah_milestone = EXCLUDED.jumlah_milestone,
          milestone_selesai = EXCLUDED.milestone_selesai, persen_progres = EXCLUDED.persen_progres,
          hari_tanpa_aktivitas = EXCLUDED.hari_tanpa_aktivitas, flag_ta_aktif = EXCLUDED.flag_ta_aktif,
          flag_risiko_tinggi = EXCLUDED.flag_risiko_tinggi, flag_memiliki_roadmap = EXCLUDED.flag_memiliki_roadmap,
          is_backfill = false`;
  }
  return loaded;
}

async function loadBimbingan(tx: Tx, dims: ReturnType<typeof dimensions>, items: Ta[], waktu: Set<number>, rejects: Reject[]) {
  let loaded = 0;
  const ids: string[] = [];
  for (const ta of items) {
    for (const assignment of ta.pembimbing) {
      for (const b of assignment.bimbingan) {
        const reject = (alasan: string) => rejects.push({ tabel: "fact_bimbingan", id: b.id, alasan });
        if (!ta.mahasiswa.prodi) { reject("mahasiswa tanpa prodi"); continue; }
        const key = semesterKey(b.submittedAt);
        if (!waktu.has(key)) { reject(`semester ${key} di luar dim_waktu`); continue; }
        let jam: number | null;
        try { jam = jamRespons(b.submittedAt, b.reviewedAt); } catch { reject("jam respons negatif"); continue; }
        const mahasiswaKey = await dims.mahasiswa(S2, ta.mahasiswa);
        const prodiKey = await dims.prodi(S2, ta.mahasiswa.prodi);
        const dosenKey = await dims.dosen(assignment.dosen);
        const nama = { MENUNGGU: "Menunggu", TERVALIDASI: "Tervalidasi", PERLU_REVISI: "Perlu revisi" }[b.status];
        const [sr] = await tx.$queryRaw<{ status_review_key: number }[]>`
          INSERT INTO dw_bimbingan.dim_status_review (mahasiswa_key, dosen_key, kode_status, nama_status)
          VALUES (${mahasiswaKey}, ${dosenKey}, ${b.status}, ${nama})
          ON CONFLICT (mahasiswa_key, dosen_key, kode_status) DO UPDATE SET nama_status = EXCLUDED.nama_status
          RETURNING status_review_key`;
        const reviewed = b.reviewedAt ? 1 : 0;
        ids.push(b.id);
        loaded += await tx.$executeRaw`
          INSERT INTO dw_bimbingan.fact_bimbingan (bimbingan_id, semester_key, prodi_key, status_review_key,
            jumlah_review_selesai, jumlah_tervalidasi, jumlah_perlu_revisi, jam_respons)
          VALUES (${b.id}::uuid, ${key}, ${prodiKey}, ${sr.status_review_key}, ${reviewed},
            ${b.status === "TERVALIDASI" ? 1 : 0}, ${b.status === "PERLU_REVISI" ? 1 : 0}, ${jam})
          ON CONFLICT (bimbingan_id) DO UPDATE SET semester_key = EXCLUDED.semester_key, prodi_key = EXCLUDED.prodi_key,
            status_review_key = EXCLUDED.status_review_key, jumlah_review_selesai = EXCLUDED.jumlah_review_selesai,
            jumlah_tervalidasi = EXCLUDED.jumlah_tervalidasi, jumlah_perlu_revisi = EXCLUDED.jumlah_perlu_revisi,
            jam_respons = EXCLUDED.jam_respons`;
      }
    }
  }
  await tx.$executeRaw`DELETE FROM dw_bimbingan.fact_bimbingan WHERE bimbingan_id <> ALL(${ids}::uuid[])`;
  return loaded;
}

async function loadPenyelesaian(
  tx: Tx, dims: ReturnType<typeof dimensions>, kategoriKey: Map<string, number>, items: Ta[], waktu: Set<number>, rejects: Reject[],
) {
  let loaded = 0;
  const ids: string[] = [];
  for (const ta of items) {
    if (ta.status !== "ACTIVE" && ta.status !== "COMPLETED") continue;
    const reject = (alasan: string) => rejects.push({ tabel: "fact_penyelesaian", id: ta.id, alasan });
    if (!ta.mahasiswa.prodi) { reject("mahasiswa tanpa prodi"); continue; }
    if (!ta.tanggalMulai) { reject("tanggal mulai kosong"); continue; }
    const selesai = ta.status === "COMPLETED";
    if (selesai && (!ta.tanggalSelesai || ta.tanggalSelesai < ta.tanggalMulai)) { reject("tanggal selesai tidak valid"); continue; }
    const key = selesai ? semesterKey(ta.tanggalSelesai!) : 0;
    if (!waktu.has(key)) { reject(`semester ${key} di luar dim_waktu`); continue; }
    const hari = selesai ? durasiHari(ta.tanggalMulai, ta.tanggalSelesai!) : null;
    const bulan = hari === null ? null : durasiBulan(hari);
    const kategori = bulan === null ? "BELUM_SELESAI" : kategoriDurasi(bulan);
    ids.push(ta.id);
    const counted = ta.ujian.filter((u) => u.status === "TERJADWAL" || u.status === "SELESAI");
    const mahasiswaKey = await dims.mahasiswa(S3, ta.mahasiswa);
    const prodiKey = await dims.prodi(S3, ta.mahasiswa.prodi, mahasiswaKey);
    loaded += await tx.$executeRaw`
      INSERT INTO dw_penyelesaian.fact_penyelesaian (tugas_akhir_id, semester_key, prodi_key, kategori_key, tanggal_mulai,
        tanggal_selesai, jumlah_selesai, durasi_hari, durasi_bulan, jumlah_jadwal_seminar, jumlah_jadwal_sidang)
      VALUES (${ta.id}::uuid, ${key}, ${prodiKey}, ${kategoriKey.get(kategori)}, ${ta.tanggalMulai}, ${selesai ? ta.tanggalSelesai : null},
        ${selesai ? 1 : 0}, ${hari}, ${bulan}, ${counted.filter((u) => u.jenis === "SEMINAR_HASIL").length},
        ${counted.filter((u) => u.jenis === "SIDANG").length})
      ON CONFLICT (tugas_akhir_id) DO UPDATE SET semester_key = EXCLUDED.semester_key, prodi_key = EXCLUDED.prodi_key,
        kategori_key = EXCLUDED.kategori_key, tanggal_mulai = EXCLUDED.tanggal_mulai, tanggal_selesai = EXCLUDED.tanggal_selesai,
        jumlah_selesai = EXCLUDED.jumlah_selesai, durasi_hari = EXCLUDED.durasi_hari, durasi_bulan = EXCLUDED.durasi_bulan,
        jumlah_jadwal_seminar = EXCLUDED.jumlah_jadwal_seminar, jumlah_jadwal_sidang = EXCLUDED.jumlah_jadwal_sidang`;
  }
  await tx.$executeRaw`DELETE FROM dw_penyelesaian.fact_penyelesaian WHERE tugas_akhir_id <> ALL(${ids}::uuid[])`;
  return loaded;
}

/** Quality check (Tabel 9 & 11). Gagal = seluruh load dibatalkan (rollback). */
async function qualityChecks(
  tx: Tx, currentKey: number, expected: { progres: number; bimbingan: number; penyelesaian: number }, frozenBefore: string,
): Promise<Check[]> {
  const one = async (query: Prisma.Sql) => n((await tx.$queryRaw<{ v: unknown }[]>(query))[0]?.v);
  const checks: Check[] = [];
  const equal = (nama: string, nilai: number, target: number) => checks.push({ nama, lulus: nilai === target, nilai: `${nilai}/${target}` });
  const zero = (nama: string, nilai: number) => checks.push({ nama, lulus: nilai === 0, nilai });

  equal("DW1: 1 baris per TA pada semester berjalan", await one(Prisma.sql`SELECT count(*) AS v FROM dw_progres.fact_progres_semester WHERE semester_key = ${currentKey}`), expected.progres);
  const frozenAfter = await frozenChecksum(tx, currentKey);
  checks.push({ nama: "DW1: baris semester tertutup tidak berubah", lulus: frozenAfter === frozenBefore, nilai: frozenAfter === frozenBefore ? "sama" : "berubah" });
  zero("DW1: flag risiko tinggi sesuai kategori", await one(Prisma.sql`
    SELECT count(*) AS v FROM dw_progres.fact_progres_semester f JOIN dw_progres.dim_risiko r USING (risiko_key)
    WHERE (f.flag_risiko_tinggi = 1) <> (r.kategori_risiko = 'TINGGI')`));
  equal("DW2: 1 fakta per bimbingan (cocok OLTP)", await one(Prisma.sql`SELECT count(*) AS v FROM dw_bimbingan.fact_bimbingan`), expected.bimbingan);
  zero("DW2: MENUNGGU tidak punya jam respons", await one(Prisma.sql`
    SELECT count(*) AS v FROM dw_bimbingan.fact_bimbingan f JOIN dw_bimbingan.dim_status_review s USING (status_review_key)
    WHERE s.kode_status = 'MENUNGGU' AND f.jam_respons IS NOT NULL`));
  equal("DW3: 1 fakta per TA ACTIVE/COMPLETED (cocok OLTP)", await one(Prisma.sql`SELECT count(*) AS v FROM dw_penyelesaian.fact_penyelesaian`), expected.penyelesaian);
  zero("DW3: ACTIVE tanpa durasi dan semester 0", await one(Prisma.sql`
    SELECT count(*) AS v FROM dw_penyelesaian.fact_penyelesaian WHERE jumlah_selesai = 0 AND (durasi_hari IS NOT NULL OR semester_key <> 0)`));
  zero("DW3: kategori durasi sesuai batas 4/8/12 bulan", await one(Prisma.sql`
    SELECT count(*) AS v FROM dw_penyelesaian.fact_penyelesaian f JOIN dw_penyelesaian.dim_kategori_durasi k USING (kategori_key)
    WHERE k.kategori_durasi <> CASE WHEN f.durasi_bulan IS NULL THEN 'BELUM_SELESAI' WHEN f.durasi_bulan < 4 THEN '0-4 bulan'
      WHEN f.durasi_bulan < 8 THEN '4-8 bulan' WHEN f.durasi_bulan <= 12 THEN '8-12 bulan' ELSE 'PERLU_VERIFIKASI' END`));
  checks.push({ nama: "DW3: TA > 12 bulan menunggu verifikasi", lulus: true, info: true, nilai: await one(Prisma.sql`
    SELECT count(*) AS v FROM dw_penyelesaian.fact_penyelesaian f JOIN dw_penyelesaian.dim_kategori_durasi k USING (kategori_key)
    WHERE k.kategori_durasi = 'PERLU_VERIFIKASI'`) });
  return checks;
}

/** timeoutMs: batas transaksi load. Cron Vercel (region sin1, dekat Neon) cukup singkat; jalan manual dari jauh perlu lebih lama. */
export async function runEtl({ oltp, dw, trigger, now = new Date(), timeoutMs = 55_000 }: { oltp: PrismaClient; dw: PrismaClient; trigger: Trigger; now?: Date; timeoutMs?: number }) {
  const [log] = await dw.$queryRaw<{ run_id: number }[]>`INSERT INTO public.etl_run_log (trigger) VALUES (${trigger}) RETURNING run_id`;
  try {
    const items = await extract(oltp);
    const today = jakartaCalendarDate(now);
    const currentKey = semesterKey(now);
    const rejects: Reject[] = [];

    const result = await dw.$transaction(async (tx) => {
      const waktu = new Set((await tx.$queryRaw<{ k: number }[]>`SELECT semester_key AS k FROM dw_progres.dim_waktu`).map((r) => r.k));
      if (!waktu.has(currentKey)) throw new Error(`Semester ${currentKey} belum ada di dim_waktu; perluas rentang di dw/ddl.sql.`);
      const statusKey = await lookup(tx, Prisma.sql`SELECT kode_status AS k, status_key AS v FROM dw_progres.dim_status_ta`);
      const kategoriKey = await lookup(tx, Prisma.sql`SELECT kategori_durasi AS k, kategori_key AS v FROM dw_penyelesaian.dim_kategori_durasi`);
      const dims = dimensions(tx, today);
      const frozenBefore = await frozenChecksum(tx, currentKey);

      const rows = {
        progres: await loadProgres(tx, dims, statusKey, items, currentKey, now, false, rejects),
        bimbingan: await loadBimbingan(tx, dims, items, waktu, rejects),
        penyelesaian: await loadPenyelesaian(tx, dims, kategoriKey, items, waktu, rejects),
        progres_backfill: 0,
      };
      const totalBimbingan = items.reduce((sum, ta) => sum + ta.pembimbing.reduce((s, p) => s + p.bimbingan.length, 0), 0);
      const count = (tabel: string) => rejects.filter((r) => r.tabel === tabel).length;
      const checks = await qualityChecks(tx, currentKey, {
        progres: rows.progres,
        bimbingan: totalBimbingan - count("fact_bimbingan"),
        penyelesaian: items.filter((ta) => ta.status === "ACTIVE" || ta.status === "COMPLETED").length - count("fact_penyelesaian"),
      }, frozenBefore);
      const failed = checks.filter((check) => !check.lulus);
      if (failed.length) throw Object.assign(new Error(`Quality check gagal: ${failed.map((c) => c.nama).join("; ")}`), { checks });

      if (trigger === "BACKFILL") {
        // Default tim #4: isi semester lalu yang belum ada sebagai perkiraan bertanda is_backfill.
        const earliest = Math.max(20241, Math.min(...items.map((ta) => semesterKey(ta.createdAt))));
        for (let key = semesterSebelumnya(currentKey); key >= earliest; key = semesterSebelumnya(key)) {
          const end = akhirSemester(key);
          const asOf = new Date(end.getTime() + (24 * 60 - 7 * 60) * 60_000 - 1000); // 23:59:59 WIB
          rows.progres_backfill += await loadProgres(tx, dims, statusKey, items, key, asOf, true, rejects);
        }
      }
      return { rows, checks };
    }, { timeout: timeoutMs, maxWait: 20_000 });

    await dw.$executeRaw`UPDATE public.etl_run_log SET status = 'SUCCESS', finished_at = now(),
      rows_loaded = ${JSON.stringify(result.rows)}::jsonb, rejected = ${JSON.stringify(rejects)}::jsonb,
      checks = ${JSON.stringify(result.checks)}::jsonb WHERE run_id = ${log.run_id}`;
    return { runId: log.run_id, status: "SUCCESS" as const, ...result, rejected: rejects };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const checks = (error as { checks?: Check[] }).checks ?? null;
    await dw.$executeRaw`UPDATE public.etl_run_log SET status = 'FAILED', finished_at = now(), error = ${message},
      checks = ${checks ? JSON.stringify(checks) : null}::jsonb WHERE run_id = ${log.run_id}`;
    throw error;
  }
}
