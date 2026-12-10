import type {
  AuditEntry,
  Bootstrap,
  CountLine,
  CountSession,
  DuplicateGroup,
  ExportRecord,
  ImportPreview,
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
import type { Me, WorkspaceSettings } from "../domain/types.ts";
import { api, downloadFromApi } from "./api.ts";
import type { DataPort } from "./port.ts";

const enc = encodeURIComponent;

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export const httpPort: DataPort = {
  mode: "live",
  bootstrap: () => api<Bootstrap>("GET", "/me"),

  listSessions: async (includeDeleted) =>
    (await api<{ sessions: SessionListEntry[] }>("GET", `/sessions${qs({ deleted: includeDeleted ? 1 : null })}`)).sessions,
  createSession: async (input) => (await api<{ session: CountSession }>("POST", "/sessions", input)).session,
  updateSession: async (id, input) => (await api<{ session: CountSession }>("PATCH", `/sessions/${enc(id)}`, input)).session,
  closeSession: async (id, expectedVersion, acknowledgePending) =>
    (await api<{ session: CountSession }>("POST", `/sessions/${enc(id)}/close`, { expectedVersion, acknowledgePending })).session,
  reopenSession: async (id, expectedVersion) =>
    (await api<{ session: CountSession }>("POST", `/sessions/${enc(id)}/reopen`, { expectedVersion })).session,
  deleteSession: async (id, input) => {
    await api("POST", `/sessions/${enc(id)}/delete`, input);
  },
  restoreSession: async (id) => (await api<{ session: CountSession }>("POST", `/sessions/${enc(id)}/restore`, {})).session,
  purgeExpired: async (dryRun) =>
    (await api<{ sessions: { id: string; name: string; deletedAt: string | null }[] }>("POST", "/admin/purge-expired", { dryRun }))
      .sessions,
  overview: (id) => api<Overview>("GET", `/sessions/${enc(id)}/overview`),
  revision: async (id) =>
    (await api<{ revision: string }>("GET", `/sessions/${enc(id)}/revision`, undefined, { timeoutMs: 8000 })).revision,

  listLines: (sessionId, q) =>
    api<Page<CountLine>>(
      "GET",
      `/sessions/${enc(sessionId)}/lines${qs({ q: q.q, category: q.category, location: q.location, state: q.state, page: q.page, pageSize: q.pageSize })}`,
    ),
  listDeletedLines: async (sessionId) => (await api<{ items: CountLine[] }>("GET", `/sessions/${enc(sessionId)}/lines?deleted=1`)).items,
  createLine: (sessionId, input) => api<SaveResult>("POST", `/sessions/${enc(sessionId)}/lines`, input),
  updateLine: (id, input) => api<SaveResult>("PATCH", `/lines/${enc(id)}`, input),
  deleteLine: async (id, expectedVersion) => (await api<{ line: CountLine }>("POST", `/lines/${enc(id)}/delete`, { expectedVersion })).line,
  restoreLine: async (id) => (await api<{ line: CountLine }>("POST", `/lines/${enc(id)}/restore`, {})).line,
  lookup: (sessionId, code) => api<LookupResult>("GET", `/sessions/${enc(sessionId)}/lookup${qs({ code })}`),

  duplicates: async (sessionId) => (await api<{ groups: DuplicateGroup[] }>("GET", `/sessions/${enc(sessionId)}/duplicates`)).groups,
  reviewDuplicate: async (sessionId, input) =>
    (await api<{ group: DuplicateGroup }>("POST", `/sessions/${enc(sessionId)}/duplicates`, input)).group,

  listExports: async (sessionId) => (await api<{ exports: ExportRecord[] }>("GET", `/sessions/${enc(sessionId)}/exports`)).exports,
  createExport: async (sessionId, kind, expectedVersion) =>
    (await api<{ export: ExportRecord }>("POST", `/sessions/${enc(sessionId)}/exports`, { kind, expectedVersion })).export,
  downloadExport: async (exportId, format, bom, locale) => {
    await downloadFromApi("GET", `/exports/${enc(exportId)}/download${qs({ format, bom: bom ? 1 : 0, locale })}`);
  },

  masters: async (kind, includeInactive) =>
    (await api<{ entries: MasterEntry[] }>("GET", `/masters/${kind}${qs({ all: includeInactive ? 1 : null })}`)).entries,
  createMaster: async (kind, name) => (await api<{ entry: MasterEntry }>("POST", `/masters/${kind}`, { name, isActive: true })).entry,
  updateMaster: async (kind, id, input) => (await api<{ entry: MasterEntry }>("PATCH", `/masters/${kind}/${enc(id)}`, input)).entry,
  reorderMaster: async (kind, ids) => (await api<{ entries: MasterEntry[] }>("POST", `/masters/${kind}/reorder`, { ids })).entries,
  items: (q) => api<Page<Item>>("GET", `/items${qs({ q: q.q, all: q.includeInactive ? 1 : 0, page: q.page, pageSize: q.pageSize })}`),
  createItem: async (input) => (await api<{ item: Item }>("POST", "/items", input)).item,
  updateItem: async (id, input) => (await api<{ item: Item }>("PATCH", `/items/${enc(id)}`, input)).item,

  importPreview: (body) => api<ImportPreview>("POST", "/imports/preview", body, { timeoutMs: 60_000 }),
  importCommit: (body) => api<ImportResult>("POST", "/imports/commit", body, { timeoutMs: 120_000 }),

  updateWorkspace: async (input) => (await api<{ workspace: WorkspaceSettings }>("PATCH", "/workspace", input)).workspace,
  updateProfile: async (input) => (await api<{ me: Me }>("PATCH", "/me", input)).me,
  changePassword: async (currentPassword, newPassword) => {
    await api("POST", "/me/password", { currentPassword, newPassword });
  },
  users: () => api<{ users: UserEntry[]; invitations: InvitationEntry[] }>("GET", "/users"),
  updateUser: async (id, input) => (await api<{ user: UserEntry }>("PATCH", `/users/${enc(id)}`, input)).user,
  createInvitation: async (input) => {
    const r = await api<{ token: string }>("POST", "/invitations", input);
    return { token: r.token };
  },
  revokeInvitation: async (id) => {
    await api("DELETE", `/invitations/${enc(id)}`);
  },
  createPasswordReset: (userId) => api<{ token: string; expiresAt: string }>("POST", `/users/${enc(userId)}`, {}),
  audit: (q) => api<{ items: AuditEntry[]; nextBefore: string | null }>("GET", `/audit${qs({ before: q.before, action: q.action })}`),
  verifyAudit: async () =>
    (await api<{ verification: { checked: number; firstBrokenSeq: string | null } }>("GET", "/audit?verify=1")).verification,
  downloadBackup: async (password) => {
    await downloadFromApi("POST", "/admin/backup", { password });
  },
  logout: async () => {
    await api("POST", "/auth/logout", {});
  },
};
