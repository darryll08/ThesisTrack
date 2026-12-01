import { timingSafeEqual } from "node:crypto";
import { dwEtl } from "@/lib/dw/client";
import { runEtl } from "@/lib/dw/etl";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Dipanggil Vercel Cron harian (vercel.json) dengan header Authorization: Bearer CRON_SECRET.
export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const result = await runEtl({ oltp: prisma, dw: dwEtl(), trigger: "CRON" });
    return Response.json({ runId: result.runId, status: result.status, rows: result.rows, rejected: result.rejected.length });
  } catch (error) {
    return Response.json({ status: "FAILED", error: error instanceof Error ? error.message : "ETL gagal" }, { status: 500 });
  }
}
