import { createHash } from "node:crypto";
import { canonicalJson, type ExportSnapshot } from "../../domain/export.ts";
import { AppError } from "../errors.ts";

export function snapshotDigest(snapshot: ExportSnapshot): string {
  return createHash("sha256").update(canonicalJson(snapshot), "utf8").digest("hex");
}
export function verifySnapshotDigest(snapshot: ExportSnapshot, expected: string): void {
  if (snapshotDigest(snapshot) !== expected) throw new AppError(500, "export_integrity");
}


const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function evidenceDigest(snapshotSha: string, locations: (string | null)[]): string {
  return createHash("sha256").update(canonicalJson({ snapshotSha, locations }), "utf8").digest("hex");
}

export function freezeLocationEvidence(snapshotSha: string, locations: (string | null)[]) {
  return locations.some((value) => value !== null) ? { locations, digest: evidenceDigest(snapshotSha, locations) } : null;
}

export function verifyLocationEvidence(raw: unknown, snapshotSha: string, rowCount: number): (string | null)[] | null {
  if (raw === null) return null; // Exports from before this migration stay unattributed.
  if (typeof raw !== "object" || raw === undefined) throw new AppError(500, "export_integrity");
  const { locations, digest } = raw as { locations?: unknown; digest?: unknown };
  if (!Array.isArray(locations) || locations.length !== rowCount ||
      !locations.every((v) => v === null || (typeof v === "string" && UUID.test(v))) ||
      digest !== evidenceDigest(snapshotSha, locations)) throw new AppError(500, "export_integrity");
  return locations;
}
