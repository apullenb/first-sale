import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/db/client";

const TIMEOUT_MS = 3_000;
const NO_STORE = { "Cache-Control": "no-store" };

// Public uptime check: only says whether the database answers
export async function GET() {
  // Always at request time, never prerendered at build
  await connection();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      getDb().execute(sql`select 1`),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
      }),
    ]);
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: NO_STORE });
  } finally {
    clearTimeout(timer);
  }
}
