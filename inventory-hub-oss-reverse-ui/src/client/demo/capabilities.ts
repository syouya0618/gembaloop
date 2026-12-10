import type { DataPort } from "../port.ts";

/**
 * Which DataPort operations the browser demo implements and which exist only on a server (shared mode).
 * `satisfies Record<…>` makes this list exhaustive: adding an operation to DataPort fails the type check until it is
 * classified here, so a new feature cannot silently miss the demo. tests/unit/demo-guide.test.ts checks that the demo
 * refuses exactly the "server-only" operations, and the demo guide lists them for visitors.
 */
export type DemoSupport = "demo" | "server-only";
export type PortOperation = Exclude<keyof DataPort, "mode">;

export const DEMO_SUPPORT = {
  bootstrap: "demo",
  listSessions: "demo",
  createSession: "demo",
  updateSession: "demo",
  closeSession: "demo",
  reopenSession: "demo",
  deleteSession: "demo",
  restoreSession: "demo",
  purgeExpired: "demo",
  overview: "demo",
  revision: "demo",
  listLines: "demo",
  listDeletedLines: "demo",
  createLine: "demo",
  updateLine: "demo",
  deleteLine: "demo",
  restoreLine: "demo",
  lookup: "demo",
  duplicates: "demo",
  reviewDuplicate: "demo",
  listExports: "demo",
  createExport: "demo",
  downloadExport: "demo",
  masters: "demo",
  createMaster: "demo",
  updateMaster: "demo",
  reorderMaster: "demo",
  items: "demo",
  createItem: "demo",
  updateItem: "demo",
  importPreview: "demo",
  importCommit: "demo",
  updateWorkspace: "demo",
  audit: "demo",
  logout: "demo",
  updateProfile: "server-only",
  changePassword: "server-only",
  users: "server-only",
  updateUser: "server-only",
  createInvitation: "server-only",
  revokeInvitation: "server-only",
  createPasswordReset: "server-only",
  verifyAudit: "server-only",
  downloadBackup: "server-only",
} as const satisfies Record<PortOperation, DemoSupport>;

/**
 * Server-only features as visitors see them (labels: `demoGuide.only_<key>` in src/i18n). First-run setup and sign-in
 * are pages, not DataPort operations, so they have no operations here.
 */
export const SERVER_ONLY_FEATURES: readonly { key: string; operations: readonly PortOperation[] }[] = [
  { key: "setup", operations: [] },
  { key: "users", operations: ["users", "updateUser", "createInvitation", "revokeInvitation", "createPasswordReset"] },
  { key: "account", operations: ["updateProfile", "changePassword"] },
  { key: "auditVerify", operations: ["verifyAudit"] },
  { key: "backup", operations: ["downloadBackup"] },
];

export function serverOnlyOperations(): PortOperation[] {
  return (Object.keys(DEMO_SUPPORT) as PortOperation[]).filter((op) => DEMO_SUPPORT[op] === "server-only");
}
