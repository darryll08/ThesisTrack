// ETL manual: npm run etl  |  isi perkiraan semester lalu: npm run etl -- --backfill
import { PrismaClient } from "@prisma/client";
import { runEtl } from "../src/lib/dw/etl.ts";

const url = process.env.DW_ETL_URL;
if (!url) throw new Error("DW_ETL_URL belum diatur.");
const oltp = new PrismaClient();
const dw = new PrismaClient({ datasourceUrl: url });

try {
  const result = await runEtl({ oltp, dw, trigger: process.argv.includes("--backfill") ? "BACKFILL" : "MANUAL", timeoutMs: 15 * 60_000 });
  console.log(`ETL run #${result.runId} ${result.status}`, result.rows);
  for (const check of result.checks) console.log(`${check.lulus ? "OK  " : "GAGAL"} ${check.nama}: ${check.nilai}`);
  if (result.rejected.length) console.log("Ditolak staging:", result.rejected);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await Promise.all([oltp.$disconnect(), dw.$disconnect()]);
}
