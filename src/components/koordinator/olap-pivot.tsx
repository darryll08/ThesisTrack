import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { PivotRow } from "@/lib/dw/queries";

// Warna per kategori: baik = hijau, menengah = kuning, buruk = merah; frekuensi bimbingan memakai warna netral.
const HSL: Record<string, string> = {
  hijau: "142 40% 52%", kuning: "43 85% 55%", merah: "0 65% 62%", ungu: "252 40% 64%", biru: "205 55% 62%", abu: "210 8% 70%",
};
const KATEGORI_WARNA: Record<string, keyof typeof HSL> = {
  RENDAH: "hijau", SEDANG: "kuning", TINGGI: "merah",
  "1-2 kali": "ungu", "3-5 kali": "biru", "6+ kali": "hijau",
  "1 semester": "hijau", "2 semester": "kuning", GAGAL: "merah", MASIH_BERJALAN: "abu",
};
export const warnaKategori = (kategori: string, alpha = 1) =>
  `hsl(${HSL[KATEGORI_WARNA[kategori] ?? "ungu"]} / ${alpha})`;
const warna = (kategori: string, alpha = 1) => `hsl(${HSL[KATEGORI_WARNA[kategori] ?? "ungu"]} / ${alpha})`;
export const kategoriLabel = (value: string) => value.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

type Props = {
  rows: PivotRow[];
  kategori: string[];
  baris: "prodi" | "periode";
  caption: string;
  drillHref: (perKey: number, prodi: string, kategori: string) => string;
  /** Nama kolom yang lebih mudah dibaca, ditampilkan sebagai keterangan di atas tabel. */
  legend?: Record<string, string>;
  /** Baris total dan persentase; dimatikan bila angka lintas periode tidak boleh dijumlahkan. */
  showTotal?: boolean;
  /** Kategori yang persentasenya ditampilkan sebagai kolom tambahan di kanan Total (mis. TINGGI). */
  persenKategori?: string;
  /** Kolom tambahan di kanan Total yang nilainya dihitung di luar pivot (mis. % selesai per periode). */
  kolomTambahan?: { label: string; nilai: (rowKey: string) => string; total: string };
  /** Satu kolom tambahan di dalam setiap grup (prodi), mis. jumlah sesi bimbingan. */
  kolomGrup?: { label: string; nilai: (rowKey: string, groupKey: string) => string; total: (groupKey: string) => string };
};

/** Tabel silang periode × prodi × kategori (pivot), seperti Tabel 3, 5, dan 7 laporan. Setiap angka bisa di-drill-down. */
export function OlapPivot({ rows, kategori, baris, caption, drillHref, legend, showTotal = true, persenKategori, kolomTambahan, kolomGrup }: Props) {
  if (!rows.length) return <p className="py-4 text-sm text-slate-600">Tidak ada data untuk filter ini.</p>;
  const periods = [...new Map(rows.map((r) => [r.per_key, r.per_label])).entries()].sort((a, b) => a[0] - b[0]);
  const prodis = [...new Set(rows.map((r) => r.prodi))].sort();
  const value = (perKey: number, prodi: string, kat: string) =>
    rows.find((r) => r.per_key === perKey && r.prodi === prodi && r.kategori === kat)?.n ?? 0;

  const byProdi = baris === "prodi";
  const rowItems = byProdi ? prodis.map((p) => ({ key: p, label: p })) : periods.map(([key, label]) => ({ key: String(key), label }));
  const groups = byProdi ? periods.map(([key, label]) => ({ key: String(key), label })) : prodis.map((p) => ({ key: p, label: p }));
  const cell = (rowKey: string, groupKey: string, kat: string) => {
    const [perKey, prodi] = byProdi ? [Number(groupKey), rowKey] : [Number(rowKey), groupKey];
    return { perKey, prodi, n: value(perKey, prodi, kat) };
  };
  const rowTotal = (rowKey: string) => groups.reduce((sum, g) => sum + kategori.reduce((s, k) => s + cell(rowKey, g.key, k).n, 0), 0);
  const max = Math.max(1, ...rows.map((r) => r.n));
  // Heatmap pastel per kategori: makin banyak, makin pekat (opacity 10-45%).
  const heat = (n: number, kat: string) => (n ? { background: warna(kat, Number((0.1 + 0.35 * (n / max)).toFixed(2))) } : undefined);
  const columnTotal = (groupKey: string, kat: string) => rowItems.reduce((sum, r) => sum + cell(r.key, groupKey, kat).n, 0);
  const groupTotal = (groupKey: string) => kategori.reduce((sum, k) => sum + columnTotal(groupKey, k), 0);
  const grandTotal = rowItems.reduce((sum, r) => sum + rowTotal(r.key), 0);
  const persen = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

  const header = (k: string) => legend?.[k]?.replace(/ \(.*\)$/, "") ?? kategoriLabel(k);

  return (
    <div className="overflow-x-auto">
      <table className="olap-pivot w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th rowSpan={2} scope="col">{byProdi ? "Program studi" : "Periode"}</th>
            {groups.map((g) => <th key={g.key} colSpan={kategori.length + (kolomGrup ? 1 : 0)} scope="colgroup">{g.label}</th>)}
            <th rowSpan={2} scope="col">Total</th>
            {persenKategori ? <th rowSpan={2} scope="col">% {header(persenKategori)}</th> : null}
            {kolomTambahan ? <th rowSpan={2} scope="col">{kolomTambahan.label}</th> : null}
          </tr>
          <tr>{groups.map((g) => [...kategori.map((k) => <th key={`${g.key}-${k}`} scope="col">{header(k)}</th>),
            kolomGrup ? <th key={`${g.key}-grup`} scope="col" className="olap-pivot-grup">{kolomGrup.label}</th> : null])}</tr>
        </thead>
        <tbody>
          {rowItems.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              {groups.map((g) => [...kategori.map((k) => {
                const c = cell(r.key, g.key, k);
                return <td key={`${g.key}-${k}`} style={heat(c.n, k)}>{c.n ? <Link href={drillHref(c.perKey, c.prodi, k)} title="Lihat daftar mahasiswa">{c.n}<ArrowUpRight size={9} strokeWidth={2.5} aria-hidden="true" /></Link> : <span className="text-slate-400">0</span>}</td>;
              }), kolomGrup ? <td key={`${g.key}-grup`} className="olap-pivot-grup">{kolomGrup.nilai(r.key, g.key)}</td> : null])}
              <td className="font-semibold">{rowTotal(r.key)}</td>
              {persenKategori ? <td>{persen(groups.reduce((sum, g) => sum + cell(r.key, g.key, persenKategori).n, 0), rowTotal(r.key))}</td> : null}
              {kolomTambahan ? <td>{kolomTambahan.nilai(r.key)}</td> : null}
            </tr>
          ))}
        </tbody>
        {showTotal ? <tfoot>
          <tr>
            <th scope="row">Total</th>
            {groups.map((g) => [...kategori.map((k) => <td key={`${g.key}-${k}`}>{columnTotal(g.key, k)}</td>),
              kolomGrup ? <td key={`${g.key}-grup`} className="olap-pivot-grup">{kolomGrup.total(g.key)}</td> : null])}
            <td>{grandTotal}</td>
            {persenKategori ? <td>{persen(groups.reduce((sum, g) => sum + columnTotal(g.key, persenKategori), 0), grandTotal)}</td> : null}
            {kolomTambahan ? <td>{kolomTambahan.total}</td> : null}
          </tr>
          {/* Satu kategori saja (difilter) selalu 100% per prodi, jadi baris persentase disembunyikan. */}
          {kategori.length > 1 ? <tr className="olap-pivot-pct">
            <th scope="row">Persentase</th>
            {groups.map((g) => [...kategori.map((k) => <td key={`${g.key}-${k}`}>{persen(columnTotal(g.key, k), groupTotal(g.key))}</td>),
              kolomGrup ? <td key={`${g.key}-grup`} className="olap-pivot-grup" /> : null])}
            <td />
            {persenKategori ? <td /> : null}
            {kolomTambahan ? <td /> : null}
          </tr> : null}
        </tfoot> : null}
      </table>
    </div>
  );
}

/** Skala sumbu X yang mudah dibaca: kelipatan 1, 2, 5, 10, 20, ... */
function skala(maxValue: number) {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
  const step = steps.find((s) => maxValue / s <= 5) ?? Math.ceil(maxValue / 5);
  const max = Math.max(step, Math.ceil(maxValue / step) * step);
  return { max, step, ticks: Array.from({ length: max / step + 1 }, (_, i) => i * step) };
}

/** Grafik batang vertikal dikelompokkan per periode: satu batang per kategori, angka di atas batang, rincian saat hover. */
export function OlapColumns({ rows, kategori, title, labels }: { rows: PivotRow[]; kategori: string[]; title: string; labels?: Record<string, string> }) {
  const periods = [...new Map(rows.map((r) => [r.per_key, r.per_label])).entries()].sort((a, b) => a[0] - b[0]);
  if (!periods.length) return null;
  const nama = (k: string) => labels?.[k] ?? kategoriLabel(k);
  const groups = periods.map(([key, label]) => ({
    label,
    values: kategori.map((k) => rows.filter((r) => r.per_key === key && r.kategori === k).reduce((s, r) => s + r.n, 0)),
  }));
  const { max, step, ticks } = skala(Math.max(1, ...groups.flatMap((g) => g.values)));
  const persen = (n: number, values: number[]) => {
    const total = values.reduce((sum, v) => sum + v, 0);
    return kategori.length > 1 && total ? `${Math.round((n / total) * 100)}%` : null;
  };
  return (
    <figure className="olap-cols" aria-label={title}>
      <figcaption>{kategori.map((k) => <span key={k}><i style={{ background: warna(k, 0.75) }} />{nama(k)}</span>)}</figcaption>
      <div className="olap-cols-plot">
        <div className="olap-cols-y" aria-hidden="true">{ticks.map((t) => <span key={t} style={{ bottom: `${(t / max) * 100}%` }}>{t}</span>)}</div>
        <div className="olap-cols-area" style={{ backgroundSize: `100% ${(step / max) * 100}%` }}>
          {groups.map((g) => (
            <div key={g.label} className="olap-cols-group">
              {g.values.map((n, i) => (
                <span key={kategori[i]} className="olap-col" tabIndex={n ? 0 : -1} aria-label={`${g.label}, ${nama(kategori[i])}: ${n}`}
                  style={{ height: `${(n / max) * 100}%`, background: warna(kategori[i], 0.75) }}>
                  {n ? <b className="olap-col-value">{n}{persen(n, g.values) ? <small>{persen(n, g.values)}</small> : null}</b> : null}
                  {n ? <span className="olap-tip" role="tooltip"><i style={{ background: warna(kategori[i], 0.75) }} />{nama(kategori[i])}<b>{n}{persen(n, g.values) ? ` (${persen(n, g.values)})` : ""}</b></span> : null}
                </span>
              ))}
              <span className="olap-cols-label">{g.label}</span>
            </div>
          ))}
        </div>
      </div>
    </figure>
  );
}
