// Membuat schema, tabel, dan isi statis thesistrack_dw. Aman dijalankan ulang.
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const url = process.env.DW_ETL_URL;
if (!url) throw new Error("DW_ETL_URL belum diatur.");
const dw = new PrismaClient({ datasourceUrl: url });
const ddl = readFileSync(new URL("./ddl.sql", import.meta.url), "utf8")
  .replace(/^\s*--.*$/gm, "")
  .split(/;\s*$/m)
  .map((statement) => statement.trim())
  .filter(Boolean);

try {
  for (const statement of ddl) await dw.$executeRawUnsafe(statement);
  console.log(`thesistrack_dw siap: ${ddl.length} statement dijalankan.`);
} finally {
  await dw.$disconnect();
}
