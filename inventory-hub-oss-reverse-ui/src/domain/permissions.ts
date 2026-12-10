import type { Role, SessionStatus } from "./types.ts";

/**
 * Permission matrix (single source for the UI; the database enforces the same rules).
 *
 * | action                     | admin            | worker              | viewer |
 * |----------------------------|------------------|---------------------|--------|
 * | read sessions / lines      | yes              | yes                 | yes    |
 * | add line                   | active           | active              | no     |
 * | edit / delete line         | active, closed   | active              | no     |
 * | restore deleted line       | active, closed   | active, own deletes | no     |
 * | create / close / reopen    | yes              | no                  | no     |
 * | final export               | closed           | no                  | no     |
 * | draft export               | active, closed   | no                  | no     |
 * | download final export      | yes              | yes                 | yes    |
 * | masters, users, settings   | yes              | no                  | no     |
 * | audit log                  | yes              | no                  | no     |
 * Exported sessions are read-only for everyone.
 */
export function canAddLine(role: Role, status: SessionStatus): boolean {
  return status === "active" && (role === "admin" || role === "worker");
}

export function canEditLine(role: Role, status: SessionStatus): boolean {
  if (status === "active") return role === "admin" || role === "worker";
  if (status === "closed") return role === "admin";
  return false;
}

export const canDeleteLine = canEditLine;

export function canRestoreLine(role: Role, status: SessionStatus, deletedById: string | null, userId: string): boolean {
  if (!canEditLine(role, status)) return false;
  return role === "admin" || deletedById === userId;
}

export function canReviewDuplicates(role: Role, status: SessionStatus): boolean {
  return canEditLine(role, status);
}

export function isAdmin(role: Role): boolean {
  return role === "admin";
}

export interface SessionActions {
  close: boolean;
  reopen: boolean;
  exportFinal: boolean;
  exportDraft: boolean;
  rename: boolean;
  remove: boolean;
}

export function sessionActions(role: Role, status: SessionStatus): SessionActions {
  const admin = role === "admin";
  return {
    close: admin && status === "active",
    reopen: admin && status === "closed",
    exportFinal: admin && status === "closed",
    exportDraft: admin && status !== "exported",
    rename: admin && status !== "exported",
    remove: admin,
  };
}

export type SessionTransition = "close" | "reopen" | "export";

const TRANSITIONS: Record<SessionTransition, { from: SessionStatus; to: SessionStatus }> = {
  close: { from: "active", to: "closed" },
  reopen: { from: "closed", to: "active" },
  export: { from: "closed", to: "exported" },
};

export function nextStatus(current: SessionStatus, transition: SessionTransition): SessionStatus | null {
  const t = TRANSITIONS[transition];
  return t.from === current ? t.to : null;
}
