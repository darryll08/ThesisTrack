import Link from "next/link";
import { TugasAkhirStatus } from "@prisma/client";
import { OlapColumns, OlapPivot, kategoriLabel } from "@/components/koordinator/olap-pivot";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/lib/auth";
import { formatJakartaDate, formatJakartaDateTime } from "@/lib/date-display";
import { dwRead } from "@/lib/dw/client";
import {
  DURASI, RISIKO, STATUS_REVIEW, bimbingan, bimbinganDetail, filterOptions, parseFilter, penyelesaian,
  penyelesaianDetail, progres, progresDetail, type Filter,
} from "@/lib/dw/queries";
import { prisma } from "@/lib/prisma";

const KEYS = ["tahun", "semester", "prodi", "risiko", "review", "durasi"] as const;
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
  const baris = "periode";
  const drill = parseDrill(params);

  const items = await prisma.tugasAkhir.findMany({
    where: { status: { in: [TugasAkhirStatus.ACTIVE, TugasAkhirStatus.COMPLETED] } },
    select: { status: true },
  });
  const selesai = items.filter((item) => item.status === TugasAkhirStatus.COMPLETED).length;
  const aktif = items.length - selesai;
  const persenSelesai = items.length ? (selesai / items.length) * 100 : 0;
  const warehouse = await loadWarehouse(f, drill);
  const drillHref = (dd: string) => (perKey: number, prodi: string, kategori: string) =>
    `${hrefWith(params, { dd, dper: perKey, dprodi: prodi, dkat: kategori })}#${dd}`;
  const closeDrill = (dd: string) => `${hrefWith(params, {})}#${dd}`;
  const perLabel = f.level === "tahun" ? "Tahun akademik" : "Semester";

  return <main className="mx-auto min-h-screen max-w-7xl space-y-6 p-6 sm:p-10">
    <PageHeader eyebrow="KOORDINATOR" title="Analisis Tugas Akhir" />
    <section className="ta-card" aria-label="Ringkasan tugas akhir">
      <div className="ta-donut-wrap">
        <svg viewBox="0 0 42 42" className="ta-donut" aria-hidden="true">
          <circle cx="21" cy="21" r="15.915" className="ta-donut-aktif" />
          <circle cx="21" cy="21" r="15.915" className="ta-donut-value" strokeDasharray={`${persenSelesai} ${100 - persenSelesai}`} strokeDashoffset="25" />
        </svg>
        <span className="ta-donut-label"><b>{fmt(persenSelesai, 0)}%</b>selesai</span>
      </div>
      <div className="ta-card-body">
        <p className="ta-card-title">Tugas akhir</p>
        <p className="ta-card-number">{items.length}</p>
        <p className="ta-legend"><span><i className="is-selesai" />Selesai <b>{selesai}</b></span><span><i className="is-aktif" />Sedang dikerjakan <b>{aktif}</b></span></p>
      </div>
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
          {(["risiko", "review", "durasi"] as const).map((k) => typeof params[k] === "string" && params[k] ? <input key={k} type="hidden" name={k} value={params[k] as string} /> : null)}
          <div className="olap-filter-actions"><button className="rounded bg-blue-700 px-4 py-2 text-white">Terapkan</button><Link href="/koordinator/analytics" className="rounded border border-slate-300 px-4 py-2">Reset</Link></div>
        </form>
      </section>

      <section id="dw1" className="olap-panel">
        <div className="section-title"><p className="eyebrow">PROGRES DAN RISIKO</p><h2>Risiko Keterlambatan per {perLabel}</h2></div>
        <SectionFilter params={params} name="risiko" label="Risiko" anchor="dw1" value={f.risiko} options={RISIKO} />
        <OlapColumns rows={warehouse.dw1.pivot} kategori={warehouse.dw1.kategori} title="Jumlah TA per tingkat risiko" />
        <OlapPivot rows={warehouse.dw1.pivot} kategori={warehouse.dw1.kategori} baris={baris} caption="Distribusi risiko per prodi dan periode" drillHref={drillHref("dw1")} />
        <div className="olap-grid">
          <table className="olap-table"><caption>Ringkasan per {perLabel.toLowerCase()}</caption>
            <thead><tr><th>{perLabel}</th><th title="Jumlah TA berstatus ACTIVE pada akhir periode">TA aktif</th><th title="TA aktif yang tidak ada aktivitas 30 hari atau lebih">Risiko tinggi</th><th>% risiko tinggi</th><th title="Rata-rata persentase item roadmap yang sudah selesai">Rata-rata progres roadmap</th></tr></thead>
            <tbody>{warehouse.dw1.ringkas.map((r) => <tr key={r.per_key}><th scope="row">{r.per_label}</th><td>{r.aktif}</td><td>{r.tinggi}</td><td>{pct(r.tinggi, r.aktif)}</td><td>{r.rata_progres === null ? "—" : `${fmt(r.rata_progres)}%`}</td></tr>)}</tbody>
          </table>
          {!f.risiko && warehouse.dw1.pivot.length ? (() => {
            const latest = Math.max(...warehouse.dw1.pivot.map((r) => r.per_key));
            const rowsLatest = warehouse.dw1.pivot.filter((r) => r.per_key === latest);
            return <table className="olap-table"><caption>Risiko tinggi per prodi, {rowsLatest[0].per_label}</caption>
              <thead><tr><th>Prodi</th><th>TA aktif</th><th>Risiko tinggi</th><th>% risiko tinggi</th></tr></thead>
              <tbody>{[...new Set(rowsLatest.map((r) => r.prodi))].sort().map((prodi) => {
                const rows = rowsLatest.filter((r) => r.prodi === prodi);
                const total = rows.reduce((sum, r) => sum + r.n, 0);
                const tinggi = rows.filter((r) => r.kategori === "TINGGI").reduce((sum, r) => sum + r.n, 0);
                return <tr key={prodi}><th scope="row">{prodi}</th><td>{total}</td><td>{tinggi}</td><td>{pct(tinggi, total)}</td></tr>;
              })}</tbody>
            </table>;
          })() : null}
        </div>
        {drill?.dw === "dw1" && warehouse.detail ? <DrillPanel title={`${drill.prodi} · ${kategoriLabel(drill.kategori)}`} close={closeDrill("dw1")}
          head={["NIM", "Mahasiswa", "Periode", "Status TA", "Progres", "Hari tanpa aktivitas"]}
          rows={(warehouse.detail as Awaited<ReturnType<typeof progresDetail>>).map((r) => [r.nim ?? "—", r.nama, r.periode, r.status, `${fmt(r.persen_progres)}%`, fmt(r.hari_tanpa_aktivitas, 0)])} /> : null}
      </section>

      <section id="dw2" className="olap-panel">
        <div className="section-title"><p className="eyebrow">BIMBINGAN</p><h2>Pengajuan Bimbingan per {perLabel}</h2></div>
        <SectionFilter params={params} name="review" label="Status bimbingan" anchor="dw2" value={f.review} options={STATUS_REVIEW} />
        <OlapColumns rows={warehouse.dw2.pivot} kategori={warehouse.dw2.kategori} title="Jumlah pengajuan bimbingan per status" />
        <OlapPivot rows={warehouse.dw2.pivot} kategori={warehouse.dw2.kategori} baris={baris} caption="Pengajuan bimbingan per prodi, periode, dan status review" drillHref={drillHref("dw2")} />
        <div className="olap-grid">
          <table className="olap-table"><caption>Ringkasan bimbingan per {perLabel.toLowerCase()}</caption>
            <thead><tr><th>{perLabel}</th><th>Jumlah pengajuan</th><th>Sudah direview</th><th title="Dari pengajuan yang sudah direview">% diminta revisi</th><th title="Rata-rata jam dari mahasiswa mengajukan sampai dosen mereview">Rata-rata lama review (jam)</th></tr></thead>
            <tbody>{warehouse.dw2.ringkas.map((r) => <tr key={r.per_key}><th scope="row">{r.per_label}</th><td>{r.pengajuan}</td><td>{r.review}</td><td>{pct(r.revisi, r.review)}</td><td>{fmt(r.jam)}</td></tr>)}</tbody>
          </table>
          <table className="olap-table"><caption>Review per dosen</caption>
            <thead><tr><th>Dosen</th><th>Jumlah review</th><th>% diminta revisi</th><th title="Rata-rata jam dari mahasiswa mengajukan sampai dosen mereview">Rata-rata lama review (jam)</th></tr></thead>
            <tbody>{warehouse.dw2.dosen.map((d) => <tr key={`${d.nama_dosen}-${d.nip}`}><th scope="row">{d.nama_dosen}</th><td>{d.review}</td><td>{pct(d.revisi, d.review)}</td><td>{fmt(d.jam)}</td></tr>)}</tbody>
          </table>
        </div>
        {drill?.dw === "dw2" && warehouse.detail ? <DrillPanel title={`${drill.prodi} · ${kategoriLabel(drill.kategori)}`} close={closeDrill("dw2")}
          head={["NIM", "Mahasiswa", "Dosen", "Jumlah", "Rata-rata lama review (jam)"]}
          rows={(warehouse.detail as Awaited<ReturnType<typeof bimbinganDetail>>).map((r) => [r.nim ?? "—", r.nama, r.nama_dosen, String(r.jumlah), fmt(r.jam)])} /> : null}
      </section>

      <section id="dw3" className="olap-panel">
        <div className="section-title"><p className="eyebrow">PENYELESAIAN</p><h2>TA Selesai per {perLabel}</h2></div>
        <SectionFilter params={params} name="durasi" label="Lama pengerjaan" anchor="dw3" value={f.durasi} options={DURASI} labels={DURASI_LEGEND} />
        <OlapColumns rows={warehouse.dw3.pivot} kategori={warehouse.dw3.kategori} title="Jumlah TA selesai per lama pengerjaan" labels={DURASI_LEGEND} />
        <OlapPivot rows={warehouse.dw3.pivot} kategori={warehouse.dw3.kategori} baris={baris} caption="Penyelesaian per prodi, periode selesai, dan lama pengerjaan" drillHref={drillHref("dw3")} legend={DURASI_LEGEND} />
        <p className="olap-note">Belum selesai: <strong>{warehouse.dw3.belumSelesai}</strong> TA</p>
        <div className="olap-grid">
          <table className="olap-table"><caption>Ringkasan TA selesai per {perLabel.toLowerCase()}</caption>
            <thead><tr><th>{perLabel}</th><th>TA selesai</th><th>Rata-rata lama (hari)</th><th>Rata-rata lama (bulan)</th></tr></thead>
            <tbody>{warehouse.dw3.ringkas.map((r) => <tr key={r.per_key}><th scope="row">{r.per_label}</th><td>{r.selesai}</td><td>{fmt(r.rata_hari, 0)}</td><td>{fmt(r.rata_bulan)}</td></tr>)}</tbody>
          </table>
          <table className="olap-table"><caption>Persentase selesai menurut semester mulai TA</caption>
            <thead><tr><th>Semester mulai</th><th title="Semua TA yang mulai di semester ini">Jumlah TA</th><th>Sudah selesai</th><th>% selesai</th></tr></thead>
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

/** Filter khusus satu bagian; filter lain di URL tetap dibawa. */
function SectionFilter({ params, name, label, anchor, value, options, labels }: {
  params: Params; name: string; label: string; anchor: string; value: string | null;
  options: readonly string[]; labels?: Record<string, string>;
}) {
  return <form method="get" action={`/koordinator/analytics#${anchor}`} className="section-filter">
    {KEYS.filter((k) => k !== name && typeof params[k] === "string" && params[k]).map((k) => <input key={k} type="hidden" name={k} value={params[k] as string} />)}
    <label>{label}<select name={name} defaultValue={value ?? ""}><option value="">Semua</option>{options.map((v) => <option key={v} value={v}>{labels?.[v] ?? kategoriLabel(v)}</option>)}</select></label>
    <button className="rounded border border-slate-300 px-3 py-1.5">Terapkan</button>
  </form>;
}

