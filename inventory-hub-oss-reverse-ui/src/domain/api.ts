import type { DuplicateGroup } from "./duplicates.ts";
import type { ImportMapping, ImportOptions, ImportPlan } from "./import.ts";
import type { CountLine, CountSession, Item, MasterEntry, Me, Page, Role, SessionStats, WorkspaceSettings } from "./types.ts";

/** Response shapes shared by the HTTP API, the in-browser demo and the UI. */

export interface SessionListEntry extends CountSession {
  lineCount: number;
  countedCount: number;
}

export interface Overview {
  session: CountSession;
  stats: SessionStats;
  recent: CountLine[];
  revision: string;
}

export interface SaveResult {
  line: CountLine;
  sameSku: number;
  replayed: boolean;
}

export interface LookupResult {
  code: string;
  item: { id: string; sku: string; name: string; unit: string; category: string | null; location: string | null; isActive: boolean } | null;
  lines: CountLine[];
}

export interface ExportRecord {
  id: string;
  sessionId: string;
  kind: "final" | "draft";
  rowCount: number;
  createdAt: string;
  createdByName: string | null;
  sha256: string;
}

export interface UserEntry {
  id: string;
  loginId: string;
  displayName: string;
  role: Role;
  status: "active" | "disabled";
  createdAt: string;
  version: number;
}

export interface InvitationEntry {
  id: string;
  loginId: string;
  displayName: string | null;
  role: Role;
  createdAt: string;
  expiresAt: string;
  createdByName: string | null;
}

export interface AuditEntry {
  id: string;
  occurredAt: string;
  actorLabel: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  sessionId: string | null;
  details: Record<string, unknown>;
}

export interface ImportRequestBody {
  kind: "items" | "lines";
  sessionId: string | null;
  fileName: string | null;
  csv: string;
  mapping?: ImportMapping;
  options: ImportOptions;
}

export interface ImportPreview {
  header: string[];
  mapping: ImportMapping;
  plan: ImportPlan;
  totalRows: number;
  fingerprint: string;
}

export interface ImportResult {
  jobId: string;
  inserted: number;
  updated: number;
  skipped: number;
  errors: number;
  newMasters: ImportPlan["newMasters"];
}

export interface Bootstrap {
  me: Me;
  workspace: WorkspaceSettings;
}

export type { CountLine, CountSession, DuplicateGroup, Item, MasterEntry, Page, SessionStats };
