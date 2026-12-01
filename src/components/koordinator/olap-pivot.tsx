import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { PivotRow } from "@/lib/dw/queries";

const COLORS = ["#2f7d5b", "#c9962b", "#a1373f", "#51438c"];
export const kategoriLabel = (value: string) => value.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

type Props = {
  rows: PivotRow[];
  kategori: string[];
  baris: "prodi" | "periode";
  caption: string;
  drillHref: (perKey: number, prodi: string, kategori: string) => string;
};

/** Tabel silang periode × prodi × kategori (pivot), seperti Tabel 3, 5, dan 7 laporan. Setiap angka bisa di-drill-down. */
export function OlapPivot({ rows, kategori, baris, caption, drillHref }: Props) {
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
  // Heatmap pastel: makin banyak, makin pekat (maks 60% opacity).
  const heat = (n: number) => (n ? { background: `hsl(252 45% 72% / ${(0.12 + 0.48 * (n / max)).toFixed(2)})` } : undefined);
  const columnTotal = (groupKey: string, kat: string) => rowItems.reduce((sum, r) => sum + cell(r.key, groupKey, kat).n, 0);

  return (
    <div className="overflow-x-auto">
      <table className="olap-pivot w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th rowSpan={2} scope="col">{byProdi ? "Program studi" : "Periode"}</th>
            {groups.map((g) => <th key={g.key} colSpan={kategori.length} scope="colgroup">{g.label}</th>)}
            <th rowSpan={2} scope="col">Total</th>
          </tr>
          <tr>{groups.map((g) => kategori.map((k) => <th key={`${g.key}-${k}`} scope="col">{kategoriLabel(k)}</th>))}</tr>
        </thead>
        <tbody>
          {rowItems.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              {groups.map((g) => kategori.map((k) => {
                const c = cell(r.key, g.key, k);
                return <td key={`${g.key}-${k}`} style={heat(c.n)}>{c.n ? <Link href={drillHref(c.perKey, c.prodi, k)} title="Lihat daftar mahasiswa">{c.n}<ArrowUpRight size={9} strokeWidth={2.5} aria-hidden="true" /></Link> : <span className="text-slate-400">0</span>}</td>;
              }))}
              <td className="font-semibold">{rowTotal(r.key)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            {groups.map((g) => kategori.map((k) => <td key={`${g.key}-${k}`}>{columnTotal(g.key, k)}</td>))}
            <td>{rowItems.reduce((sum, r) => sum + rowTotal(r.key), 0)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Grafik batang bertumpuk per periode. Angka lengkap tetap ada di tabel pivot. */
export function OlapBars({ rows, kategori, title }: { rows: PivotRow[]; kategori: string[]; title: string }) {
  const periods = [...new Map(rows.map((r) => [r.per_key, r.per_label])).entries()].sort((a, b) => a[0] - b[0]);
  const sums = periods.map(([key, label]) => ({
    label,
    parts: kategori.map((k) => rows.filter((r) => r.per_key === key && r.kategori === k).reduce((s, r) => s + r.n, 0)),
  }));
  const max = Math.max(1, ...sums.map((s) => s.parts.reduce((a, b) => a + b, 0)));
  if (!periods.length) return null;
  return (
    <figure className="olap-bars" aria-label={title}>
      <figcaption>
        {kategori.map((k, i) => <span key={k}><i style={{ background: COLORS[i % COLORS.length] }} />{kategoriLabel(k)}</span>)}
      </figcaption>
      {sums.map((s) => {
        const total = s.parts.reduce((a, b) => a + b, 0);
        return (
          <div key={s.label} className="olap-bar-row">
            <span>{s.label}</span>
            <div className="olap-bar" style={{ width: `${(total / max) * 100}%` }} title={`${s.label}: ${total}`}>
              {s.parts.map((n, i) => n ? <span key={kategori[i]} style={{ flexGrow: n, background: COLORS[i % COLORS.length] }} title={`${kategoriLabel(kategori[i])}: ${n}`} /> : null)}
            </div>
            <strong>{total}</strong>
          </div>
        );
      })}
    </figure>
  );
}
