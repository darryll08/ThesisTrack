import Link from "next/link";
import { TugasAkhirStatus } from "@prisma/client";
import { OlapBars, OlapPivot, kategoriLabel } from "@/components/koordinator/olap-pivot";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/lib/auth";
import { formatJakartaDate, formatJakartaDateTime } from "@/lib/date-display";
import { dwRead } from "@/lib/dw/client";
import {
  DURASI, RISIKO, STATUS_REVIEW, bimbingan, bimbinganDetail, filterOptions, parseFilter, penyelesaian,
  penyelesaianDetail, progres, progresDetail, type Filter,
} from "@/lib/dw/queries";
import { calculateAnalytics } from "@/lib/phase5";
import { prisma } from "@/lib/prisma";

const KEYS = ["tahun", "semester", "prodi", "level", "baris", "risiko", "review", "durasi"] as const;
const fmt = (value: number | null | undefined, digits = 1) =>
  value === null || value === undefined ? "—" : value.toLocaleString("id-ID", { maximumFractionDigits: digits });
const DURASI_LEGEND = {
  "0-4 bulan": "Cepat (0-4 bulan)", "4-8 bulan": "Tepat waktu (4-8 bulan)",
  "8-12 bulan": "Lambat (8-12 bulan)", PERLU_VERIFIKASI: "Perlu verifikasi (> 12 bulan)",
};
const pct = (part: number, whole: number) => (whole ? `${fmt((part / whole) * 100)}%` : "—");

type Params = Record<string, string | string[] | undefined>;

function hrefWith(params: Params, overrides: Record<string, string | number | null>) {
  const query = new URLSearchParams();
  for (const key of KEYS) if (typeof params[key] === "string" && params[key]) query.set(key, params[key] as string);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null || value === "") query.delete(key);
    else query.set(key, String(value));
  }
  const text = query.toString();
  return `/koordinator/analytics${text ? `?${text}` : ""}`;
}

function parseDrill(params: Params) {
  const dd = params.dd;
  const perKey = Number(params.dper);
  const prodi = typeof params.dprodi === "string" && /^[A-Za-z0-9_-]{1,20}$/.test(params.dprodi) ? params.dprodi : null;
  const kat = typeof params.dkat === "string" ? params.dkat : "";
  const allowed = dd === "dw1" ? RISIKO : dd === "dw2" ? STATUS_REVIEW : dd === "dw3" ? DURASI : null;
  if (!allowed || !Number.isInteger(perKey) || !prodi || !(allowed as readonly string[]).includes(kat)) return null;
  return { dw: dd as "dw1" | "dw2" | "dw3", perKey, prodi, kategori: kat };
}

async function loadWarehouse(f: Filter, drill: ReturnType<typeof parseDrill>) {
  const dw = dwRead();
  if (!dw) return { state: "unconfigured" as const };
  try {
    const [options, dw1, dw2, dw3, detail] = await Promise.all([
      filterOptions(dw), progres(dw, f), bimbingan(dw, f), penyelesaian(dw, f),
      drill?.dw === "dw1" ? progresDetail(dw, f, drill.perKey, drill.prodi, drill.kategori)
        : drill?.dw === "dw2" ? bimbinganDetail(dw, f, drill.perKey, drill.prodi, drill.kategori)
          : drill?.dw === "dw3" ? penyelesaianDetail(dw, f, drill.perKey, drill.prodi, drill.kategori) : null,
    ]);
    return { state: "ready" as const, options, dw1, dw2, dw3, detail };
  } catch (error) {
    console.error("Dashboard DW gagal dibaca", error);
    return { state: "error" as const };
  }
}

export default async function AnalyticsPage({ searchParams }: PageProps<"/koordinator/analytics">) {
  await requireRole("KOORDINATOR");
  const params = await searchParams;
  const f = parseFilter(params);
  const baris = params.baris === "periode" ? "periode" : "prodi";
  const drill = parseDrill(params);

  const items = await prisma.tugasAkhir.findMany({
    where: { status: { in: [TugasAkhirStatus.ACTIVE, TugasAkhirStatus.COMPLETED] } },
    include: { milestones: true },
  });
  const analytics = calculateAnalytics(items);
  const selesai = items.filter((item) => item.status === TugasAkhirStatus.COMPLETED).length;
  const aktif = items.length - selesai;
  const itemRoadmap = items.flatMap((item) => item.milestones);
  const itemSelesai = itemRoadmap.filter((m) => m.status === "SELESAI").length;
  const warehouse = await loadWarehouse(f, drill);
  const drillHref = (dd: string) => (perKey: number, prodi: string, kategori: string) =>
    `${hrefWith(params, { dd, dper: perKey, dprodi: prodi, dkat: kategori })}#${dd}`;
  const closeDrill = (dd: string) => `${hrefWith(params, {})}#${dd}`;
  const perLabel = f.level === "tahun" ? "Tahun akademik" : "Semester";

  return <main className="mx-auto min-h-screen max-w-7xl space-y-6 p-6 sm:p-10">
    <PageHeader eyebrow="KOORDINATOR" title="Analisis Tugas Akhir" />
    <section className="ta-count" aria-label="Jumlah tugas akhir">
      <p><strong>{analytics.population}</strong> tugas akhir</p>
      <div className="ta-split" aria-hidden="true">{aktif ? <span className="is-aktif" style={{ flexGrow: aktif }} /> : null}{selesai ? <span className="is-selesai" style={{ flexGrow: selesai }} /> : null}</div>
      <p className="ta-legend"><span><i className="is-aktif" />Sedang dikerjakan <b>{aktif}</b></span><span><i className="is-selesai" />Selesai <b>{selesai}</b></span></p>
    </section>
    <section className="analytics-metrics">
      <article><p>Rata-rata Progress Roadmap</p><strong>{analytics.averageRoadmapCompletion === null ? "N/A" : analytics.averageRoadmapCompletion.toFixed(1)}{analytics.averageRoadmapCompletion === null ? null : <span>%</span>}</strong><div className="metric-meter" aria-hidden="true"><span style={{ width: `${analytics.averageRoadmapCompletion ?? 0}%` }} /></div><small className="metric-detail">{itemSelesai} dari {itemRoadmap.length} item roadmap selesai</small></article>
      <article><p>Mahasiswa Selesai</p><strong>{analytics.completedPercentage.toFixed(1)}<span>%</span></strong><div className="metric-meter" aria-hidden="true"><span style={{ width: `${analytics.completedPercentage}%` }} /></div><small className="metric-detail">{selesai} dari {analytics.population} mahasiswa</small></article>
    </section>

    {warehouse.state === "unconfigured" ? <p role="status" className="rounded bg-amber-50 p-4 text-sm text-amber-900">Data riwayat belum tersedia.</p> : null}
    {warehouse.state === "error" ? <p role="alert" className="rounded bg-red-50 p-4 text-sm text-red-800">Data riwayat gagal dimuat.</p> : null}

    {warehouse.state === "ready" ? <>
      <section className="olap-panel">
        <div className="section-title"><p className="eyebrow">DATA</p><h2>Pilih Periode dan Prodi</h2></div>
        <p className="text-sm text-slate-600">
          {warehouse.options.refresh
            ? <>Data per {formatJakartaDateTime(warehouse.options.refresh.finished_at)}</>
            : "Belum ada data."}
        </p>
        <form className="olap-filter" method="get">
          <label>Tahun akademik<select name="tahun" defaultValue={f.tahun ?? ""}><option value="">Semua</option>{warehouse.options.tahun.map((t) => <option key={t} value={t}>{t}/{t + 1}</option>)}</select></label>
          <label>Semester<select name="semester" defaultValue={f.semester ?? ""}><option value="">Semua</option><option value="1">Ganjil</option><option value="2">Genap</option></select></label>
          <label>Prodi<select name="prodi" defaultValue={f.prodi ?? ""}><option value="">Semua</option>{warehouse.options.prodi.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>
          <label>Tampilkan per<select name="level" defaultValue={f.level}><option value="semester">Semester</option><option value="tahun">Tahun akademik</option></select></label>
          <label>Baris tabel<select name="baris" defaultValue={baris}><option value="prodi">Program studi</option><option value="periode">Periode</option></select></label>
          <label>Risiko<select name="risiko" defaultValue={f.risiko ?? ""}><option value="">Semua</option>{RISIKO.map((v) => <option key={v} value={v}>{kategoriLabel(v)}</option>)}</select></label>
          <label>Status bimbingan<select name="review" defaultValue={f.review ?? ""}><option value="">Semua</option>{STATUS_REVIEW.map((v) => <option key={v} value={v}>{kategoriLabel(v)}</option>)}</select></label>
          <label>Lama pengerjaan<select name="durasi" defaultValue={f.durasi ?? ""}><option value="">Semua</option>{DURASI.map((v) => <option key={v} value={v}>{kategoriLabel(v)}</option>)}</select></label>
          <div className="olap-filter-actions"><button className="rounded bg-blue-700 px-4 py-2 text-white">Terapkan</button><Link href="/koordinator/analytics" className="rounded border border-slate-300 px-4 py-2">Reset</Link></div>
        </form>
      </section>

      <section id="dw1" className="olap-panel">
        <div className="section-title"><p className="eyebrow">PROGRES DAN RISIKO</p><h2>Risiko Keterlambatan per {perLabel}</h2></div>
        <OlapBars rows={warehouse.dw1.pivot} kategori={warehouse.dw1.kategori} title="Distribusi risiko per periode" />
        <OlapPivot rows={warehouse.dw1.pivot} kategori={warehouse.dw1.kategori} baris={baris} caption="Distribusi risiko per prodi dan periode" drillHref={drillHref("dw1")} />
        <div className="olap-grid">
          <table className="olap-table"><caption>Ringkasan per {perLabel.toLowerCase()}</caption>
            <thead><tr><th>{perLabel}</th><th>TA aktif</th><th>Risiko tinggi</th><th>% tinggi</th><th>Rata-rata progres</th><th>Tanpa roadmap</th></tr></thead>
            <tbody>{warehouse.dw1.ringkas.map((r) => <tr key={r.per_key}><th scope="row">{r.per_label}</th><td>{r.aktif}</td><td>{r.tinggi}</td><td>{pct(r.tinggi, r.aktif)}</td><td>{r.rata_progres === null ? "—" : `${fmt(r.rata_progres)}%`}</td><td>{r.tanpa_roadmap}</td></tr>)}</tbody>
          </table>
          {!f.risiko ? <table className="olap-table"><caption>Risiko tinggi per prodi</caption>
            <thead><tr><th>Prodi</th><th>TA aktif</th><th>Tinggi</th><th>Proporsi</th></tr></thead>
            <tbody>{[...new Set(warehouse.dw1.pivot.map((r) => r.prodi))].sort().map((prodi) => {
              const rows = warehouse.dw1.pivot.filter((r) => r.prodi === prodi);
              const total = rows.reduce((s, r) => s + r.n, 0);
              const tinggi = rows.filter((r) => r.kategori === "TINGGI").reduce((s, r) => s + r.n, 0);
              return <tr key={prodi}><th scope="row">{prodi}</th><td>{total}</td><td>{tinggi}</td><td>{pct(tinggi, total)}</td></tr>;
            })}</tbody>
          </table> : null}
        </div>
        {drill?.dw === "dw1" && warehouse.detail ? <DrillPanel title={`${drill.prodi} · ${kategoriLabel(drill.kategori)}`} close={closeDrill("dw1")}
          head={["NIM", "Mahasiswa", "Periode", "Status TA", "Progres", "Hari tanpa aktivitas"]}
          rows={(warehouse.detail as Awaited<ReturnType<typeof progresDetail>>).map((r) => [r.nim ?? "—", r.nama, r.periode, r.status, `${fmt(r.persen_progres)}%`, fmt(r.hari_tanpa_aktivitas, 0)])} /> : null}
      </section>

      <section id="dw2" className="olap-panel">
        <div className="section-title"><p className="eyebrow">BIMBINGAN</p><h2>Pengajuan Bimbingan per {perLabel}</h2></div>
        <OlapBars rows={warehouse.dw2.pivot} kategori={warehouse.dw2.kategori} title="Pengajuan bimbingan per periode" />
        <OlapPivot rows={warehouse.dw2.pivot} kategori={warehouse.dw2.kategori} baris={baris} caption="Pengajuan bimbingan per prodi, periode, dan status review" drillHref={drillHref("dw2")} />
        <div className="olap-grid">
          <table className="olap-table"><caption>Ringkasan per {perLabel.toLowerCase()} pengajuan</caption>
            <thead><tr><th>{perLabel}</th><th>Pengajuan</th><th>Review selesai</th><th>% perlu revisi</th><th>Rata-rata jam respons</th></tr></thead>
            <tbody>{warehouse.dw2.ringkas.map((r) => <tr key={r.per_key}><th scope="row">{r.per_label}</th><td>{r.pengajuan}</td><td>{r.review}</td><td>{pct(r.revisi, r.review)}</td><td>{fmt(r.jam)}</td></tr>)}</tbody>
          </table>
          <table className="olap-table"><caption>Review per dosen</caption>
            <thead><tr><th>Dosen</th><th>Review</th><th>% revisi</th><th>Jam respons</th></tr></thead>
            <tbody>{warehouse.dw2.dosen.map((d) => <tr key={`${d.nama_dosen}-${d.nip}`}><th scope="row">{d.nama_dosen}</th><td>{d.review}</td><td>{pct(d.revisi, d.review)}</td><td>{fmt(d.jam)}</td></tr>)}</tbody>
          </table>
        </div>
        {drill?.dw === "dw2" && warehouse.detail ? <DrillPanel title={`${drill.prodi} · ${kategoriLabel(drill.kategori)}`} close={closeDrill("dw2")}
          head={["NIM", "Mahasiswa", "Dosen", "Jumlah", "Rata-rata jam respons"]}
          rows={(warehouse.detail as Awaited<ReturnType<typeof bimbinganDetail>>).map((r) => [r.nim ?? "—", r.nama, r.nama_dosen, String(r.jumlah), fmt(r.jam)])} /> : null}
      </section>

      <section id="dw3" className="olap-panel">
        <div className="section-title"><p className="eyebrow">PENYELESAIAN</p><h2>TA Selesai per {perLabel}</h2></div>
        <OlapBars rows={warehouse.dw3.pivot} kategori={warehouse.dw3.kategori} title="Penyelesaian per periode" />
        <OlapPivot rows={warehouse.dw3.pivot} kategori={warehouse.dw3.kategori} baris={baris} caption="Penyelesaian per prodi, periode selesai, dan lama pengerjaan" drillHref={drillHref("dw3")} legend={DURASI_LEGEND} />
        <p className="olap-note">Belum selesai: <strong>{warehouse.dw3.belumSelesai}</strong> TA</p>
        <div className="olap-grid">
          <table className="olap-table"><caption>Ringkasan TA selesai per {perLabel.toLowerCase()}</caption>
            <thead><tr><th>{perLabel}</th><th>Selesai</th><th>Rata-rata hari</th><th>Rata-rata bulan</th></tr></thead>
            <tbody>{warehouse.dw3.ringkas.map((r) => <tr key={r.per_key}><th scope="row">{r.per_label}</th><td>{r.selesai}</td><td>{fmt(r.rata_hari, 0)}</td><td>{fmt(r.rata_bulan)}</td></tr>)}</tbody>
          </table>
          <table className="olap-table"><caption>Tingkat selesai berdasarkan waktu mulai</caption>
            <thead><tr><th>Mulai</th><th>TA</th><th>Selesai</th><th>Persentase</th></tr></thead>
            <tbody>{warehouse.dw3.kohort.map((k) => <tr key={k.kohort}><th scope="row">{k.kohort}</th><td>{k.total}</td><td>{k.selesai}</td><td>{pct(k.selesai, k.total)}</td></tr>)}</tbody>
          </table>
        </div>
        {drill?.dw === "dw3" && warehouse.detail ? <DrillPanel title={`${drill.prodi} · ${kategoriLabel(drill.kategori)}`} close={closeDrill("dw3")}
          head={["NIM", "Mahasiswa", "Mulai", "Selesai", "Durasi (hari)", "Durasi (bulan)"]}
          rows={(warehouse.detail as Awaited<ReturnType<typeof penyelesaianDetail>>).map((r) => [r.nim ?? "—", r.nama, formatJakartaDate(r.tanggal_mulai), r.tanggal_selesai ? formatJakartaDate(r.tanggal_selesai) : "—", fmt(r.durasi_hari, 0), fmt(r.durasi_bulan)])} /> : null}
      </section>
    </> : null}
  </main>;
}

function DrillPanel({ title, close, head, rows }: { title: string; close: string; head: string[]; rows: string[][] }) {
  return <div className="olap-drill">
    <div className="flex items-center justify-between gap-3"><h3>{title}</h3><Link href={close} className="rounded border border-slate-300 px-3 py-1.5 text-sm">Tutup</Link></div>
    <div className="overflow-x-auto"><table className="olap-table w-full"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table></div>
    {!rows.length ? <p className="py-2 text-sm text-slate-600">Tidak ada data.</p> : null}
  </div>;
}
