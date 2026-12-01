import assert from "node:assert/strict";
import { akhirKuartal, durasiBulan, durasiHari, jamRespons, kategoriDurasi, kategoriRisiko, kuartalKey, kuartalSebelumnya, statusPadaTanggal } from "./transform.ts";

const d = (value: string) => new Date(value);

// kuartal_key mengikuti kalender Jakarta (UTC+7).
assert.equal(kuartalKey(d("2026-03-31T16:59:59Z")), 20261);
assert.equal(kuartalKey(d("2026-03-31T17:00:00Z")), 20262);
assert.equal(kuartalKey(d("2026-12-31T00:00:00Z")), 20264);
assert.equal(akhirKuartal(20261).toISOString().slice(0, 10), "2026-03-31");
assert.equal(akhirKuartal(20264).toISOString().slice(0, 10), "2026-12-31");
assert.equal(kuartalSebelumnya(20261), 20254);

// Batas kategori durasi 4/8/12 bulan (Laporan 4.3c).
assert.equal(kategoriDurasi(0), "0-4 bulan");
assert.equal(kategoriDurasi(3.99), "0-4 bulan");
assert.equal(kategoriDurasi(4), "4-8 bulan");
assert.equal(kategoriDurasi(8), "8-12 bulan");
assert.equal(kategoriDurasi(12), "8-12 bulan");
assert.equal(kategoriDurasi(12.01), "PERLU_VERIFIKASI");
assert.equal(durasiHari(d("2026-01-01"), d("2026-04-01")), 90);
assert.equal(durasiBulan(365), 11.99);

// Risiko: non-ACTIVE menjadi TIDAK_BERLAKU (Laporan 2.3c).
const now = d("2026-09-30T00:00:00Z");
assert.equal(kategoriRisiko("ACTIVE", d("2026-09-20T00:00:00Z"), now), "RENDAH");
assert.equal(kategoriRisiko("ACTIVE", d("2026-09-10T00:00:00Z"), now), "SEDANG");
assert.equal(kategoriRisiko("ACTIVE", null, now), "TINGGI");
assert.equal(kategoriRisiko("COMPLETED", null, now), "TIDAK_BERLAKU");
assert.equal(kategoriRisiko("DRAFT", null, now), "TIDAK_BERLAKU");

// Jam respons (Laporan 3.3c).
assert.equal(jamRespons(d("2026-01-01T00:00:00Z"), null), null);
assert.equal(jamRespons(d("2026-01-01T00:00:00Z"), d("2026-01-02T06:00:00Z")), 30);
assert.throws(() => jamRespons(d("2026-01-02T00:00:00Z"), d("2026-01-01T00:00:00Z")));

// Status as-of untuk snapshot/backfill.
const ta = { status: "COMPLETED" as const, createdAt: d("2026-01-05"), tanggalMulai: d("2026-02-01"), tanggalSelesai: d("2026-06-15") };
assert.equal(statusPadaTanggal(ta, d("2026-01-10")), "DRAFT");
assert.equal(statusPadaTanggal(ta, d("2026-03-31")), "ACTIVE");
assert.equal(statusPadaTanggal(ta, d("2026-06-30")), "COMPLETED");
assert.equal(statusPadaTanggal({ ...ta, status: "CANCELLED" }, d("2026-06-30")), null);
assert.equal(statusPadaTanggal(ta, d("2025-12-31")), null);

console.log("DW transform tests passed");
