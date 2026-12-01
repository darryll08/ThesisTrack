import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { PivotRow } from "@/lib/dw/queries";

// Warna per kategori: baik = hijau, menengah = kuning, buruk = merah, lainnya = ungu.
const HSL: Record<string, string> = {
  hijau: "142 40% 52%", kuning: "43 85% 55%", merah: "0 65% 62%", ungu: "252 40% 64%",
};
const KATEGORI_WARNA: Record<string, keyof typeof HSL> = {
  RENDAH: "hijau", SEDANG: "kuning", TINGGI: "merah",
  TERVALIDASI: "hijau", MENUNGGU: "kuning", PERLU_REVISI: "merah",
  "0-4 bulan": "hijau", "4-8 bulan": "kuning", "8-12 bulan": "merah", PERLU_VERIFIKASI: "ungu",
};
const warna = (kategori: string, alpha = 1) => `hsl(${HSL[KATEGORI_WARNA[kategori] ?? "ungu"]} / ${alpha})`;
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
  // Heatmap pastel per kategori: makin banyak, makin pekat (opacity 10-45%).
  const heat = (n: number, kat: string) => (n ? { background: warna(kat, Number((0.1 + 0.35 * (n / max)).toFixed(2))) } : undefined);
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
                return <td key={`${g.key}-${k}`} style={heat(c.n, k)}>{c.n ? <Link href={drillHref(c.perKey, c.prodi, k)} title="Lihat daftar mahasiswa">{c.n}<ArrowUpRight size={9} strokeWidth={2.5} aria-hidden="true" /></Link> : <span className="text-slate-400">0</span>}</td>;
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
        {kategori.map((k) => <span key={k}><i style={{ background: warna(k, 0.75) }} />{kategoriLabel(k)}</span>)}
      </figcaption>
      {sums.map((s) => {
        const total = s.parts.reduce((a, b) => a + b, 0);
        return (
          <div key={s.label} className="olap-bar-row">
            <span>{s.label}</span>
            <div className="olap-bar" style={{ width: `${(total / max) * 100}%` }} title={`${s.label}: ${total}`}>
              {s.parts.map((n, i) => n ? <span key={kategori[i]} style={{ flexGrow: n, background: warna(kategori[i], 0.75) }} title={`${kategoriLabel(kategori[i])}: ${n}`} /> : null)}
            </div>
            <strong>{total}</strong>
          </div>
        );
      })}
    </figure>
  );
}
