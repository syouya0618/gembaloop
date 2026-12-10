import type {
  AuditEntry,
  Bootstrap,
  CountLine,
  CountSession,
  DuplicateGroup,
  ExportRecord,
  ImportPreview,
  ImportRequestBody,
  ImportResult,
  InvitationEntry,
  Item,
  LookupResult,
  MasterEntry,
  Overview,
  Page,
  SaveResult,
  SessionListEntry,
  UserEntry,
} from "../domain/api.ts";
import type { LineQuery, Me, Role, WorkspaceSettings } from "../domain/types.ts";
import type { MasterKind } from "../domain/validation.ts";

/**
 * Everything the screens can do. Two implementations:
 *  - HttpPort: the real server API (shared mode)
 *  - DemoPort: fictional data kept in this browser (demo mode, no network at all)
 */
export interface LineInput {
  itemId: string | null;
  sku: string;
  name: string;
  category: string | null;
  location: string | null;
  unit: string;
  quantity: number | null;
  note: string | null;
  extra: Record<string, string>;
}

export interface ItemInput {
  sku: string;
  name: string;
  unit: string;
  categoryId: string | null;
  locationId: string | null;
  barcode: string | null;
  note: string | null;
  isActive: boolean;
}

export interface DataPort {
  readonly mode: "live" | "demo";
  bootstrap(): Promise<Bootstrap>;

  listSessions(includeDeleted: boolean): Promise<SessionListEntry[]>;
  createSession(input: { name: string; dueDate: string | null; note: string | null; prepare: "none" | "items" }): Promise<CountSession>;
  updateSession(
    id: string,
    input: { name: string; dueDate: string | null; note: string | null; expectedVersion: number },
  ): Promise<CountSession>;
  closeSession(id: string, expectedVersion: number, acknowledgePending: boolean): Promise<CountSession>;
  reopenSession(id: string, expectedVersion: number): Promise<CountSession>;
  deleteSession(id: string, input: { confirmName: string; reason: string; expectedVersion: number }): Promise<void>;
  restoreSession(id: string): Promise<CountSession>;
  purgeExpired(dryRun: boolean): Promise<{ id: string; name: string; deletedAt: string | null }[]>;
  overview(id: string): Promise<Overview>;
  revision(id: string): Promise<string>;

  listLines(sessionId: string, query: LineQuery): Promise<Page<CountLine>>;
  listDeletedLines(sessionId: string): Promise<CountLine[]>;
  createLine(sessionId: string, input: LineInput & { clientRequestId: string }): Promise<SaveResult>;
  updateLine(id: string, input: LineInput & { expectedVersion: number }): Promise<SaveResult>;
  deleteLine(id: string, expectedVersion: number): Promise<CountLine>;
  restoreLine(id: string): Promise<CountLine>;
  lookup(sessionId: string, code: string): Promise<LookupResult>;

  duplicates(sessionId: string): Promise<DuplicateGroup[]>;
  reviewDuplicate(sessionId: string, input: { skuKey: string; signature: string; note: string | null }): Promise<DuplicateGroup>;

  listExports(sessionId: string): Promise<ExportRecord[]>;
  createExport(sessionId: string, kind: "final" | "draft", expectedVersion: number): Promise<ExportRecord>;
  downloadExport(exportId: string, format: "csv" | "json", bom: boolean, locale: "ja" | "en"): Promise<void>;

  masters(kind: MasterKind, includeInactive: boolean): Promise<MasterEntry[]>;
  createMaster(kind: MasterKind, name: string): Promise<MasterEntry>;
  updateMaster(kind: MasterKind, id: string, input: { name: string; isActive: boolean; expectedVersion: number }): Promise<MasterEntry>;
  reorderMaster(kind: MasterKind, ids: string[]): Promise<MasterEntry[]>;
  items(query: { q?: string; includeInactive: boolean; page: number; pageSize: number }): Promise<Page<Item>>;
  createItem(input: ItemInput): Promise<Item>;
  updateItem(id: string, input: ItemInput & { expectedVersion: number }): Promise<Item>;

  importPreview(body: ImportRequestBody): Promise<ImportPreview>;
  importCommit(body: ImportRequestBody & { fingerprint: string }): Promise<ImportResult>;

  updateWorkspace(input: Omit<WorkspaceSettings, "version"> & { expectedVersion: number }): Promise<WorkspaceSettings>;
  updateProfile(input: { displayName: string; locale: "ja" | "en" | null; theme: "light" | "dark" | "system" | null }): Promise<Me>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  users(): Promise<{ users: UserEntry[]; invitations: InvitationEntry[] }>;
  updateUser(id: string, input: { role: Role; status: "active" | "disabled"; expectedVersion: number }): Promise<UserEntry>;
  createInvitation(input: { loginId: string; displayName: string | null; role: Role }): Promise<{ token: string }>;
  revokeInvitation(id: string): Promise<void>;
  createPasswordReset(userId: string): Promise<{ token: string; expiresAt: string }>;
  audit(query: { before?: string | null; action?: string | null }): Promise<{ items: AuditEntry[]; nextBefore: string | null }>;
  verifyAudit(): Promise<{ checked: number; firstBrokenSeq: string | null }>;
  downloadBackup(password: string): Promise<void>;
  logout(): Promise<void>;
}
