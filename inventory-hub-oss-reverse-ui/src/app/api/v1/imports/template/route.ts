import { NextResponse } from "next/server";
import { TEMPLATES } from "@/domain/import.ts";

/** CSV templates (UTF-8 with BOM so Excel opens them correctly). Contains fictional sample data only. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") === "lines" ? "lines" : "items";
  const locale = url.searchParams.get("locale") === "en" ? "en" : "ja";
  return new NextResponse(`\uFEFF${TEMPLATES[kind][locale]}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="inventory-hub-${kind}-template.csv"`,
    },
  });
}
