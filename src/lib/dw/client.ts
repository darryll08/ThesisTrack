import { PrismaClient } from "@prisma/client";

const globalForDw = globalThis as unknown as { dwRead?: PrismaClient; dwEtl?: PrismaClient };

/** Koneksi baca dashboard (role dw_reader). null jika DW belum dikonfigurasi. */
export function dwRead() {
  const url = process.env.DW_READ_URL;
  if (!url) return null;
  globalForDw.dwRead ??= new PrismaClient({ datasourceUrl: url });
  return globalForDw.dwRead;
}

/** Koneksi tulis ETL (role dw_etl). */
export function dwEtl() {
  const url = process.env.DW_ETL_URL;
  if (!url) throw new Error("DW_ETL_URL belum diatur.");
  globalForDw.dwEtl ??= new PrismaClient({ datasourceUrl: url });
  return globalForDw.dwEtl;
}
