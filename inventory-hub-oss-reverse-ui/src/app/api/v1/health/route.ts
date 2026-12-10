import { NextResponse } from "next/server";
import { getAppMode, getConfig } from "@/server/config.ts";
import { migrationStatus } from "@/server/db/migrate.ts";
import { getDb } from "@/server/runtime.ts";

export const dynamic = "force-dynamic";

/** Liveness / readiness probe. Reveals no configuration values. */
export async function GET() {
  try {
    const mode = getAppMode(getConfig());
    if (mode === "demo-only") return NextResponse.json({ status: "ok", mode, database: "not_configured" });
    const db = await getDb();
    const status = await migrationStatus(db);
    return NextResponse.json({
      status: status.pending.length === 0 ? "ok" : "degraded",
      mode,
      database: "ok",
      driver: db.kind,
      pendingMigrations: status.pending.length,
    });
  } catch {
    return NextResponse.json({ status: "error", database: "unavailable" }, { status: 503 });
  }
}
