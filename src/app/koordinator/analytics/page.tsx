import Link from "next/link";
import { OlapColumns, OlapPivot, kategoriLabel, warnaKategori } from "@/components/koordinator/olap-pivot";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/lib/auth";
import { formatJakartaDate, formatJakartaDateTime } from "@/lib/date-display";
import { dwRead } from "@/lib/dw/client";
import {
  DURASI, FREKUENSI, RISIKO, bimbingan, bimbinganDetail, filterOptions, parseFilter, penyelesaian,
  penyelesaianDetail, performaDosen, progres, progresDetail, ringkasanTa, type Filter,
} from "@/lib/dw/queries";

const KEYS = ["tahun", "semester", "prodi", "angkatan", "risiko", "frekuensi", "durasi", "dsort"] as const;
const fmt = (value: number | null | undefined, digits = 1) =>
  value === null || value === undefined ? "—" : value.toLocaleString("id-ID", { maximumFractionDigits: digits });
const pct = (part: number, whole: number) => (whole ? `${fmt((part / whole) * 100)}%` : "—");
const DURASI_LEGEND = {
  "1 semester": "Tepat waktu (1 semester, 0-4 bulan)", "2 semester": "Terlambat (2 semester, 4-8 bulan)",
  GAGAL: "Gagal (3 semester atau lebih, > 8 bulan)", MASIH_BERJALAN: "Masih berjalan",
};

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
  const allowed = dd === "dw1" ? RISIKO : dd === "dw2" ? FREKUENSI : dd === "dw3" ? DURASI : null;
  if (!allowed || !Number.isInteger(perKey) || !prodi || !(allowed as readonly string[]).includes(kat)) return null;
  return { dw: dd as "dw1" | "dw2" | "dw3", perKey, prodi, kategori: kat };
}

async function loadWarehouse(f: Filter, drill: ReturnType<typeof parseDrill>) {
  const dw = dwRead();
  if (!dw) return { state: "unconfigured" as const };
  try {
    const [options, ringkas, dw1, dw2, dosen, dw3, detail] = await Promise.all([
      filterOptions(dw), ringkasanTa(dw, f), progres(dw, f), bimbingan(dw, f), performaDosen(dw, f), penyelesaian(dw, f),
      drill?.dw === "dw1" ? progresDetail(dw, f, drill.perKey, drill.prodi, drill.kategori)
        : drill?.dw === "dw2" ? bimbinganDetail(dw, f, drill.perKey, drill.prodi, drill.kategori)
          : drill?.dw === "dw3" ? penyelesaianDetail(dw, f, drill.perKey, drill.prodi, drill.kategori) : null,
    ]);
    return { state: "ready" as const, options, ringkas, dw1, dw2, dosen, dw3, detail };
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
  const warehouse = await loadWarehouse(f, drill);
  const drillHref = (dd: string) => (perKey: number, prodi: string, kategori: string) =>
    `${hrefWith(params, { dd, dper: perKey, dprodi: prodi, dkat: kategori })}#${dd}`;
  const closeDrill = (dd: string) => `${hrefWith(params, {})}#${dd}`;
  const perLabel = f.level === "tahun" ? "Tahun akademik" : "Semester";

  return <main className="mx-auto min-h-screen max-w-7xl space-y-6 p-6 sm:p-10">
    <PageHeader eyebrow="KOORDINATOR" title="Analisis Tugas Akhir" />

    {warehouse.state === "unconfigured" ? <p role="status" className="rounded bg-amber-50 p-4 text-sm text-amber-900">Data riwayat belum tersedia.</p> : null}
    {warehouse.state === "error" ? <p role="alert" className="rounded bg-red-50 p-4 text-sm text-red-800">Data riwayat gagal dimuat.</p> : null}

    {warehouse.state === "ready" ? <>
      <section className="olap-panel">
        <div className="olap-panel-head">
          <div className="section-title"><p className="eyebrow">DATA</p><h2>Filter</h2></div>
          <p className="text-sm text-slate-600">
            {warehouse.options.refresh ? <>Data terakhir diperbarui {formatJakartaDateTime(warehouse.options.refresh.finished_at)}</> : "Belum ada data."}
          </p>
        </div>
        <form key={JSON.stringify(f)} className="olap-filter" method="get">
          <label>Tahun akademik<select name="tahun" defaultValue={f.tahun ?? ""}><option value="">Semua</option>{warehouse.options.tahun.map((t) => <option key={t} value={t}>{t}/{t + 1}</option>)}</select></label>
          <label>Semester<select name="semester" defaultValue={f.semester ?? ""}><option value="">Semua</option><option value="1">Ganjil</option><option value="2">Genap</option></select></label>
          <label>Prodi<select name="prodi" defaultValue={f.prodi ?? ""}><option value="">Semua</option>{warehouse.options.prodi.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>
          <label>Angkatan<select name="angkatan" defaultValue={f.angkatan ?? ""}><option value="">Semua</option>{warehouse.options.angkatan.map((a) => <option key={a} value={a}>{a}</option>)}</select></label>
          {(["risiko", "frekuensi", "durasi"] as const).map((k) => typeof params[k] === "string" && params[k] ? <input key={k} type="hidden" name={k} value={params[k] as string} /> : null)}
          <div className="olap-filter-actions"><button className="rounded bg-blue-700 px-4 py-2 text-white">Terapkan</button><Link href="/koordinator/analytics" className="rounded border border-slate-300 px-4 py-2">Reset</Link></div>
        </form>
      </section>

      <Ringkasan data={warehouse.ringkas} />

      <section id="dw1" className="olap-panel">
        <div className="section-title"><p className="eyebrow">PROGRES DAN RISIKO</p><h2>Risiko Keterlambatan per {perLabel}</h2></div>
        <SectionFilter params={params} name="risiko" label="Risiko" anchor="dw1" value={f.risiko} options={RISIKO} />
        <OlapColumns rows={warehouse.dw1.pivot} kategori={warehouse.dw1.kategori} title="Jumlah TA per tingkat risiko" />
        <OlapPivot rows={warehouse.dw1.pivot} kategori={warehouse.dw1.kategori} baris={baris} caption="Distribusi risiko per prodi dan periode"
          drillHref={drillHref("dw1")} persenKategori={warehouse.dw1.kategori.length > 1 ? "TINGGI" : undefined} />
        {drill?.dw === "dw1" && warehouse.detail ? <DrillPanel title={`${drill.prodi} · ${kategoriLabel(drill.kategori)}`} close={closeDrill("dw1")}
          head={["NIM", "Mahasiswa", "Angkatan", "Periode", "Status TA", "Progres", "Hari tanpa aktivitas"]}
          rows={(warehouse.detail as Awaited<ReturnType<typeof progresDetail>>).map((r) => [r.nim ?? "—", r.nama, String(r.angkatan ?? "—"), r.periode, r.status, `${fmt(r.persen_progres)}%`, fmt(r.hari_tanpa_aktivitas, 0)])} /> : null}
      </section>

      <section id="dw2" className="olap-panel">
        <div className="section-title"><p className="eyebrow">BIMBINGAN</p><h2>Intensitas Bimbingan per {perLabel}</h2></div>
        <SectionFilter params={params} name="frekuensi" label="Banyak bimbingan" anchor="dw2" value={f.frekuensi} options={FREKUENSI} />
        <OlapColumns rows={warehouse.dw2.pivot} kategori={warehouse.dw2.kategori} title="Jumlah mahasiswa menurut banyak bimbingan" />
        <OlapPivot rows={warehouse.dw2.pivot} kategori={warehouse.dw2.kategori} baris={baris} caption="Jumlah mahasiswa per prodi, periode, dan banyak bimbingan" drillHref={drillHref("dw2")} />
        <TotalBimbingan rows={warehouse.dw2.total} />
        {drill?.dw === "dw2" && warehouse.detail ? <DrillPanel title={`${drill.prodi} · ${kategoriLabel(drill.kategori)}`} close={closeDrill("dw2")}
          head={["NIM", "Mahasiswa", "Angkatan", "Dosen pembimbing", "Jumlah bimbingan"]}
          rows={(warehouse.detail as Awaited<ReturnType<typeof bimbinganDetail>>).map((r) => [r.nim ?? "—", r.nama, String(r.angkatan ?? "—"), r.dosen, String(r.jumlah)])} /> : null}
      </section>

      <section id="dosen" className="olap-panel">
        <div className="section-title"><p className="eyebrow">DOSEN</p><h2>Performa Dosen</h2></div>
        <PerformaDosen rows={warehouse.dosen} sort={typeof params.dsort === "string" ? params.dsort : "bimbingan-desc"} href={(dsort) => `${hrefWith(params, { dsort })}#dosen`} />
      </section>

      <section id="dw3" className="olap-panel">
        <div className="section-title"><p className="eyebrow">PENYELESAIAN</p><h2>Lama Penyelesaian TA per {perLabel} Mulai</h2></div>
        <SectionFilter params={params} name="durasi" label="Lama pengerjaan" anchor="dw3" value={f.durasi} options={DURASI} labels={DURASI_LEGEND} />
        <StatusBar rows={warehouse.dw3.pivot} kategori={warehouse.dw3.kategori} labels={DURASI_LEGEND} />
        <OlapColumns rows={warehouse.dw3.pivot} kategori={warehouse.dw3.kategori} title="Jumlah TA menurut lama pengerjaan" labels={DURASI_LEGEND} />
        <OlapPivot rows={warehouse.dw3.pivot} kategori={warehouse.dw3.kategori} baris={baris} caption="Lama penyelesaian per prodi dan semester mulai" drillHref={drillHref("dw3")} legend={DURASI_LEGEND} />
        <StatusSemesterMulai rows={warehouse.dw3.pivot} selesai={warehouse.dw3.selesai} kategori={warehouse.dw3.kategori} labels={DURASI_LEGEND} />
        {drill?.dw === "dw3" && warehouse.detail ? <DrillPanel title={`${drill.prodi} · ${DURASI_LEGEND[drill.kategori as keyof typeof DURASI_LEGEND]}`} close={closeDrill("dw3")}
          head={["NIM", "Mahasiswa", "Angkatan", "Mulai", "Selesai", "Lama (semester)"]}
          rows={(warehouse.detail as Awaited<ReturnType<typeof penyelesaianDetail>>).map((r) => [r.nim ?? "—", r.nama, String(r.angkatan ?? "—"), formatJakartaDate(r.tanggal_mulai), r.tanggal_selesai ? formatJakartaDate(r.tanggal_selesai) : "—", String(r.durasi_semester)])} /> : null}
      </section>
    </> : null}
  </main>;
}

function Ringkasan({ data }: { data: Awaited<ReturnType<typeof ringkasanTa>> }) {
  const persenSelesai = data.total ? (data.selesai / data.total) * 100 : 0;
  return <section className="ta-summary" aria-label="Ringkasan tugas akhir">
    <div className="ta-card">
      <div className="ta-donut-wrap">
        <svg viewBox="0 0 42 42" className="ta-donut" aria-hidden="true">
          <circle cx="21" cy="21" r="15.915" className="ta-donut-aktif" />
          <circle cx="21" cy="21" r="15.915" className="ta-donut-value" strokeDasharray={`${persenSelesai} ${100 - persenSelesai}`} strokeDashoffset="25" />
        </svg>
        <span className="ta-donut-label"><b>{fmt(persenSelesai, 0)}%</b>selesai</span>
      </div>
      <div className="ta-card-body">
        <p className="ta-card-title">Tugas akhir</p>
        <p className="ta-card-number">{data.total}</p>
        <p className="ta-legend"><span><i className="is-selesai" />Selesai <b>{data.selesai}</b></span><span><i className="is-aktif" />Belum selesai <b>{data.total - data.selesai}</b></span></p>
      </div>
    </div>
    <Bars title="Per prodi" rows={data.perProdi} total={data.total} />
    <Bars title="Per angkatan" rows={data.perAngkatan} total={data.total} />
  </section>;
}

function Bars({ title, rows, total }: { title: string; rows: { label: string; n: number }[]; total: number }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return <div className="ta-bars">
    <p className="ta-card-title">{title}</p>
    {rows.map((r) => <div key={r.label} className="ta-bar-row">
      <span>{r.label}</span>
      <span className="ta-bar-track"><i style={{ width: `${(r.n / max) * 100}%` }} /></span>
      <b>{r.n} <small>({pct(r.n, total)})</small></b>
    </div>)}
    {!rows.length ? <p className="text-sm text-slate-600">Tidak ada data.</p> : null}
  </div>;
}

const DOSEN_KOLOM = [
  { key: "nama", label: "Dosen" }, { key: "prodi", label: "Prodi" }, { key: "mahasiswa", label: "Mahasiswa dibimbing" }, { key: "bimbingan", label: "Bimbingan" },
  { key: "revisi", label: "Diminta revisi" }, { key: "jam", label: "Rata-rata lama review" },
] as const;

/** Tabel dosen yang bisa diurutkan per kolom. */
function PerformaDosen({ rows, sort, href }: {
  rows: Awaited<ReturnType<typeof performaDosen>>; sort: string; href: (dsort: string) => string;
}) {
  if (!rows.length) return <p className="text-sm text-slate-600">Tidak ada data untuk filter ini.</p>;
  const [key, dir] = sort.split("-") as [string, string];
  const value = (r: (typeof rows)[number]) =>
    key === "nama" ? r.nama_dosen : key === "prodi" ? `${r.prodi} ${r.nama_dosen}` : key === "revisi" ? (r.bimbingan ? r.revisi / r.bimbingan : 0) : key === "jam" ? r.jam ?? 0 : key === "mahasiswa" ? r.mahasiswa : r.bimbingan;
  const sorted = [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    const cmp = typeof x === "string" ? x.localeCompare(y as string, "id") : x - (y as number);
    return dir === "asc" ? cmp : -cmp;
  });
  return <div className="overflow-x-auto"><table className="dosen-table">
    <thead><tr>{DOSEN_KOLOM.map((c) => {
      const aktif = key === c.key;
      const next = aktif && dir === "desc" ? "asc" : aktif ? "desc" : c.key === "nama" || c.key === "prodi" ? "asc" : "desc";
      return <th key={c.key} aria-sort={aktif ? (dir === "asc" ? "ascending" : "descending") : "none"}>
        <Link href={href(`${c.key}-${next}`)} scroll={false} className={aktif ? "is-aktif" : ""}>{c.label}<span aria-hidden="true">{aktif ? (dir === "asc" ? "▲" : "▼") : "↕"}</span></Link>
      </th>;
    })}</tr></thead>
    <tbody>{sorted.map((d) => <tr key={d.nama_dosen}>
      <td>{d.nama_dosen}</td>
      <td>{d.prodi}</td>
      <td>{d.mahasiswa}</td>
      <td>{d.bimbingan}</td>
      <td>{d.revisi} <small>({pct(d.revisi, d.bimbingan)})</small></td>
      <td>{fmt(d.jam)} jam</td>
    </tr>)}</tbody>
  </table></div>;
}

/** Ringkasan per semester mulai: jumlah TA per kategori dan persentase yang sudah selesai. */
function StatusSemesterMulai({ rows, selesai, kategori, labels }: {
  rows: { per_key: number; per_label: string; kategori: string; n: number }[]; selesai: { per_key: number; total: number; selesai: number }[];
  kategori: string[]; labels: Record<string, string>;
}) {
  if (!selesai.length) return null;
  const periods = [...new Map(rows.map((r) => [r.per_key, r.per_label])).entries()].sort((a, b) => a[0] - b[0]);
  const n = (key: number | null, k: string) => rows.filter((r) => (key === null || r.per_key === key) && r.kategori === k).reduce((sum, r) => sum + r.n, 0);
  const total = selesai.reduce((sum, s) => sum + s.total, 0);
  const done = selesai.reduce((sum, s) => sum + s.selesai, 0);
  const nama = (k: string) => labels[k]?.replace(/ \(.*\)$/, "") ?? kategoriLabel(k);
  return <div className="overflow-x-auto"><table className="olap-table w-full">
    <caption>Status TA menurut semester mulai</caption>
    <thead><tr><th>Semester mulai</th><th>Jumlah TA</th>{kategori.map((k) => <th key={k}>{nama(k)}</th>)}<th>% selesai</th></tr></thead>
    <tbody>{periods.map(([key, label]) => {
      const s = selesai.find((x) => x.per_key === key);
      return <tr key={key}><th scope="row">{label}</th><td>{s?.total ?? 0}</td>{kategori.map((k) => <td key={k}>{n(key, k)}</td>)}<td>{pct(s?.selesai ?? 0, s?.total ?? 0)}</td></tr>;
    })}</tbody>
    <tfoot><tr><th scope="row">Total</th><td>{total}</td>{kategori.map((k) => <td key={k}>{n(null, k)}</td>)}<td>{pct(done, total)}</td></tr></tfoot>
  </table></div>;
}

/** Status semua TA dalam satu bar: proporsi tiap kategori lama pengerjaan. */
function StatusBar({ rows, kategori, labels }: { rows: { kategori: string; n: number }[]; kategori: string[]; labels: Record<string, string> }) {
  const total = rows.reduce((sum, r) => sum + r.n, 0);
  if (!total) return null;
  const parts = kategori.map((k) => ({ k, n: rows.filter((r) => r.kategori === k).reduce((sum, r) => sum + r.n, 0) })).filter((p) => p.n);
  return <div className="status-bar" aria-label={`Status ${total} TA`}>
    <p className="ta-card-title">Status {total} TA</p>
    <div className="status-bar-track">{parts.map((p) => <span key={p.k} style={{ flexGrow: p.n, background: warnaKategori(p.k, 0.75) }} title={`${labels[p.k] ?? p.k}: ${p.n}`}>{p.n}</span>)}</div>
    <div className="status-bar-pct">{parts.map((p) => <span key={p.k} style={{ flexGrow: p.n }}>{pct(p.n, total)}</span>)}</div>
  </div>;
}

/** Total bimbingan terlaksana per periode × prodi, dengan persentase terhadap total periode. */
function TotalBimbingan({ rows }: { rows: { per_key: number; per_label: string; prodi: string; n: number }[] }) {
  if (!rows.length) return null;
  const periods = [...new Map(rows.map((r) => [r.per_key, r.per_label])).entries()].sort((a, b) => a[0] - b[0]);
  const prodis = [...new Set(rows.map((r) => r.prodi))].sort();
  const value = (key: number, prodi: string) => rows.find((r) => r.per_key === key && r.prodi === prodi)?.n ?? 0;
  return <div className="overflow-x-auto"><table className="olap-pivot w-full text-sm">
    <caption className="olap-table-caption">Jumlah bimbingan per prodi</caption>
    <thead><tr><th scope="col">Periode</th>{prodis.map((p) => <th key={p} scope="col">{p}</th>)}<th scope="col">Total</th></tr></thead>
    <tbody>{periods.map(([key, label]) => {
      const total = prodis.reduce((sum, p) => sum + value(key, p), 0);
      return <tr key={key}><th scope="row">{label}</th>{prodis.map((p) => <td key={p}>{value(key, p)} <small className="text-slate-500">({pct(value(key, p), total)})</small></td>)}<td className="font-semibold">{total}</td></tr>;
    })}</tbody>
  </table></div>;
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
  return <form key={value ?? ""} method="get" action={`/koordinator/analytics#${anchor}`} className="section-filter">
    {KEYS.filter((k) => k !== name && typeof params[k] === "string" && params[k]).map((k) => <input key={k} type="hidden" name={k} value={params[k] as string} />)}
    <label>{label}<select name={name} defaultValue={value ?? ""}><option value="">Semua</option>{options.map((v) => <option key={v} value={v}>{labels?.[v] ?? kategoriLabel(v)}</option>)}</select></label>
    <button className="rounded border border-slate-300 px-3 py-1.5">Terapkan</button>
  </form>;
}
