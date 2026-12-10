import type { z } from "zod";
import type { ExportRecord, ImportPreview, ImportResult, SessionListEntry } from "../../domain/api.ts";
import { parseCsv } from "../../domain/csv.ts";
import { groupDuplicates } from "../../domain/duplicates.ts";
import { buildSnapshot, canonicalJson, type ExportSnapshot, exportFileName, renderCsv, renderJson } from "../../domain/export.ts";
import { autoMapping, type ExistingState, lineKey, planFingerprint, planImport } from "../../domain/import.ts";
import { canEditLine } from "../../domain/permissions.ts";
import { skuKey } from "../../domain/sku.ts";
import { computeStats } from "../../domain/stats.ts";
import type { CountLine, CountSession, CustomField, Item, MasterEntry, Page } from "../../domain/types.ts";
import {
  createLineInput,
  createSessionInput,
  issuesToFields,
  itemInput,
  itemUpdateInput,
  masterInput,
  masterUpdateInput,
  updateLineInput,
  updateSessionInput,
  workspaceInput,
} from "../../domain/validation.ts";
import { ApiError, saveBlob } from "../api.ts";
import type { DataPort, LineInput } from "../port.ts";
import { createSeed, DEMO_ADMIN_ID, type DemoState } from "./seed.ts";

/**
 * Demo mode: the whole app runs against fictional data kept in this browser's localStorage.
 * It never calls the server API. Business rules mirror the database triggers.
 */
const STORAGE_KEY = "inventory-hub-demo-v1";
type Line = DemoState["lines"][number];

let memory: DemoState | null = null;

function load(locale: "ja" | "en"): DemoState {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoState;
      if (parsed.version === 1) {
        memory = parsed;
        return parsed;
      }
    }
  } catch {
    // Storage unavailable (private mode) or corrupted: fall back to a fresh seed.
  }
  memory = createSeed(locale);
  persist();
  return memory;
}

function persist(): void {
  try {
    if (memory) globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // Quota or private mode: keep working in memory only.
  }
}

export function resetDemo(locale: "ja" | "en"): void {
  memory = createSeed(locale);
  persist();
}

function fail(status: number, code: string, details: Record<string, unknown> | null = null): never {
  throw new ApiError(status, code, details, null);
}

/** The same input validation as the server (src/domain/validation.ts), so the demo cannot store what the server refuses. */
function check<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) fail(422, "validation", issuesToFields(r.error));
  return r.data;
}

/** Same rule as the server (src/server/services/lines.ts cleanExtra). */
function cleanExtra(extra: Record<string, string>, fields: CustomField[], stored: Record<string, string> | null): Record<string, string> {
  const allowed = new Set(fields.map((f) => f.key));
  const out: Record<string, string> = stored ? { ...stored } : {};
  for (const [k, v] of Object.entries(extra)) {
    if (!allowed.has(k)) {
      if (stored && (stored[k] ?? "") === v) continue;
      fail(422, "validation", { [`extra.${k}`]: "unknown_field" });
    }
    if (v) out[k] = v;
    else delete out[k];
  }
  // Same size rule as the server: drop kept values of removed fields first.
  const size = (e: Record<string, string>) => new TextEncoder().encode(JSON.stringify(e)).length;
  if (size(out) <= 3800) return out;
  const configuredOnly = Object.fromEntries(Object.entries(out).filter(([k]) => allowed.has(k)));
  if (size(configuredOnly) <= 3800) return configuredOnly;
  fail(422, "validation", { extra: "too_long" });
}

/** Real SHA-256 (Web Crypto), like the server, for the digest shown in the export history. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function uuid(): string {
  return globalThis.crypto.randomUUID();
}

function now(): string {
  return new Date().toISOString();
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

export function createDemoPort(locale: "ja" | "en"): DataPort {
  const s = () => load(locale);
  const adminName = () => s().users.find((u) => u.id === DEMO_ADMIN_ID)?.name ?? "Demo admin";

  const audit = (
    action: string,
    targetType: string | null,
    targetId: string | null,
    sessionId: string | null,
    details: Record<string, unknown> = {},
  ) => {
    const st = s();
    st.seq += 1;
    st.audit.unshift({
      id: String(st.seq),
      occurredAt: now(),
      actorLabel: adminName(),
      actorRole: "admin",
      action,
      targetType,
      targetId,
      sessionId,
      details,
    });
    st.audit = st.audit.slice(0, 500);
  };
  const bump = (sessionId: string) => {
    const st = s();
    st.revisions[sessionId] = (st.revisions[sessionId] ?? 0) + 1;
  };
  const session = (id: string, allowDeleted = false): CountSession => {
    const found = s().sessions.find((x) => x.id === id);
    if (!found || (found.deletedAt && !allowDeleted)) fail(404, "session_not_found");
    return found;
  };
  const live = (sessionId: string) => s().lines.filter((l) => l.sessionId === sessionId && !l.deletedAt);
  const toLine = (l: Line): CountLine => {
    const { clientRequestId: _ignored, ...rest } = l;
    return clone(rest);
  };
  const editable = (sessionId: string) => {
    const ses = session(sessionId);
    if (!canEditLine("admin", ses.status)) fail(409, ses.status === "exported" ? "session_locked" : "session_not_editable");
    return ses;
  };
  const sameSku = (sessionId: string, sku: string, exclude: string) =>
    live(sessionId).filter((l) => l.skuKey === skuKey(sku) && l.id !== exclude).length;
  const reviewsFor = (sessionId: string) =>
    s()
      .reviews.filter((r) => r.sessionId === sessionId)
      .map((r) => ({ skuKey: r.skuKey, signature: r.signature, note: r.note, reviewedAt: r.reviewedAt, reviewedByName: r.reviewedByName }));
  const masterList = (kind: "categories" | "locations" | "units") => s()[kind];
  const done = async <T>(value: T): Promise<T> => {
    persist();
    return clone(value);
  };
  const applyLine = (line: Line, input: LineInput) => {
    const quantityChanged = line.quantity !== input.quantity;
    Object.assign(line, {
      itemId: input.itemId,
      sku: input.sku,
      skuKey: skuKey(input.sku),
      name: input.name,
      category: input.category,
      location: input.location,
      unit: input.unit,
      quantity: input.quantity,
      note: input.note,
      extra: input.extra,
    });
    if (quantityChanged) {
      line.countedByName = input.quantity === null ? null : adminName();
      line.countedAt = input.quantity === null ? null : now();
    }
    line.updatedAt = now();
    line.updatedByName = adminName();
    line.version += 1;
  };
  const existingState = (kind: "items" | "lines", sessionId: string | null): ExistingState => ({
    items: new Map(
      s().items.map((i) => [
        skuKey(i.sku),
        {
          id: i.id,
          sku: i.sku,
          name: i.name,
          unit: i.unit,
          categoryName: i.categoryName,
          locationName: i.locationName,
          barcode: i.barcode,
          note: i.note,
        },
      ]),
    ),
    categories: new Set(s().categories.map((c) => c.name.toLowerCase())),
    locations: new Set(s().locations.map((c) => c.name.toLowerCase())),
    units: new Set(s().units.map((c) => c.name.toLowerCase())),
    sessionLineKeys: new Set(kind === "lines" && sessionId ? live(sessionId).map((l) => lineKey(l.sku, l.location)) : []),
  });
  const plan = (body: Parameters<DataPort["importPreview"]>[0]) => {
    if (body.kind === "lines") {
      if (!body.sessionId) fail(422, "validation");
      // Same as the server: lines are imported only into sessions that are still open for entry.
      const ses = session(body.sessionId);
      if (ses.status !== "active") fail(409, ses.status === "exported" ? "session_locked" : "session_not_editable");
    }
    let parsed: ReturnType<typeof parseCsv>;
    try {
      parsed = parseCsv(body.csv);
    } catch (e) {
      const err = e as { code?: string; line?: number };
      fail(422, `csv_${err.code ?? "empty"}`, { line: err.line ?? null });
    }
    const mapping = body.mapping ?? autoMapping(body.kind, parsed.header);
    return { parsed, mapping, result: planImport(body.kind, parsed, mapping, body.options, existingState(body.kind, body.sessionId)) };
  };
  const fingerprint = (text: string) => {
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
    return h.toString(16).padStart(8, "0").repeat(8);
  };
  const ensureMaster = (kind: "categories" | "locations" | "units", name: string | null): MasterEntry | null => {
    if (!name) return null;
    const list = masterList(kind);
    let found = list.find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (!found) {
      found = { id: uuid(), name, sortOrder: (list.length + 1) * 10, isActive: true, version: 1 };
      list.push(found);
    }
    return found;
  };

  const port: DataPort = {
    mode: "demo",
    bootstrap: async () => ({
      me: { id: DEMO_ADMIN_ID, loginId: "demo-admin", displayName: adminName(), role: "admin", locale: null, theme: null },
      workspace: { ...clone(s().workspace) },
    }),

    listSessions: async (includeDeleted) =>
      done(
        s()
          .sessions.filter((x) => includeDeleted || !x.deletedAt)
          .sort((a, b) => Number(Boolean(a.deletedAt)) - Number(Boolean(b.deletedAt)) || b.createdAt.localeCompare(a.createdAt))
          .map(
            (x): SessionListEntry => ({
              ...x,
              lineCount: live(x.id).length,
              countedCount: live(x.id).filter((l) => l.quantity !== null).length,
            }),
          ),
      ),
    createSession: async (raw) => {
      const input = check(createSessionInput, raw);
      const ses: CountSession = {
        id: uuid(),
        name: input.name,
        status: "active",
        dueDate: input.dueDate,
        note: input.note,
        createdAt: now(),
        createdByName: adminName(),
        closedAt: null,
        exportedAt: null,
        deletedAt: null,
        deleteReason: null,
        version: 1,
      };
      s().sessions.unshift(ses);
      s().revisions[ses.id] = 0;
      if (input.prepare === "items") {
        for (const item of s().items.filter((i) => i.isActive)) {
          s().lines.push({
            id: uuid(),
            sessionId: ses.id,
            itemId: item.id,
            sku: item.sku,
            skuKey: skuKey(item.sku),
            name: item.name,
            category: item.categoryName,
            location: item.locationName,
            unit: item.unit,
            quantity: null,
            note: null,
            extra: {},
            origin: "planned",
            createdById: DEMO_ADMIN_ID,
            createdByName: adminName(),
            countedByName: null,
            countedAt: null,
            updatedAt: now(),
            updatedByName: adminName(),
            version: 1,
            deletedAt: null,
            deletedById: null,
            deletedByName: null,
            clientRequestId: null,
          });
        }
      }
      audit("session.create", "session", ses.id, ses.id, { name: ses.name });
      return done(ses);
    },
    updateSession: async (id, raw) => {
      const input = check(updateSessionInput, raw);
      const ses = session(id);
      if (ses.status === "exported") fail(409, "session_locked");
      if (ses.version !== input.expectedVersion) fail(409, "version_conflict", { current: clone(ses) });
      Object.assign(ses, { name: input.name, dueDate: input.dueDate, note: input.note, version: ses.version + 1 });
      audit("session.update", "session", id, id);
      return done(ses);
    },
    closeSession: async (id, expectedVersion, acknowledgePending) => {
      const ses = session(id);
      if (ses.status !== "active") fail(409, "invalid_status", { status: ses.status });
      if (ses.version !== expectedVersion) fail(409, "version_conflict", { current: clone(ses) });
      const pending = live(id).filter((l) => l.quantity === null).length;
      if (pending > 0 && !acknowledgePending) fail(409, "pending_not_acknowledged", { pending });
      Object.assign(ses, { status: "closed", closedAt: now(), version: ses.version + 1 });
      bump(id);
      audit("session.close", "session", id, id, { pending_at_close: pending });
      return done(ses);
    },
    reopenSession: async (id, expectedVersion) => {
      const ses = session(id);
      if (ses.status !== "closed") fail(409, "invalid_status", { status: ses.status });
      if (ses.version !== expectedVersion) fail(409, "version_conflict", { current: clone(ses) });
      Object.assign(ses, { status: "active", closedAt: null, version: ses.version + 1 });
      bump(id);
      audit("session.reopen", "session", id, id);
      return done(ses);
    },
    deleteSession: async (id, input) => {
      const ses = session(id);
      if (input.confirmName.trim() !== ses.name) fail(422, "confirm_name_mismatch");
      if (ses.version !== input.expectedVersion) fail(409, "version_conflict");
      Object.assign(ses, { deletedAt: now(), deleteReason: input.reason, version: ses.version + 1 });
      audit("session.delete", "session", id, id, { reason: input.reason });
      await done(null);
    },
    restoreSession: async (id) => {
      const ses = session(id, true);
      if (!ses.deletedAt) fail(409, "not_deleted");
      const age = Date.now() - new Date(ses.deletedAt).getTime();
      if (age > s().workspace.retentionDays * 86_400_000) fail(410, "retention_expired");
      Object.assign(ses, { deletedAt: null, deleteReason: null, version: ses.version + 1 });
      audit("session.restore", "session", id, id);
      return done(ses);
    },
    purgeExpired: async (dryRun) => {
      const limit = Date.now() - s().workspace.retentionDays * 86_400_000;
      const expired = s().sessions.filter((x) => x.deletedAt && new Date(x.deletedAt).getTime() < limit);
      if (!dryRun && expired.length > 0) {
        const ids = new Set(expired.map((x) => x.id));
        const st = s();
        st.sessions = st.sessions.filter((x) => !ids.has(x.id));
        st.lines = st.lines.filter((l) => !ids.has(l.sessionId));
        st.exports = st.exports.filter((e) => !ids.has(e.sessionId));
        audit("session.purge_expired", "session", null, null, { count: expired.length });
      }
      return done(expired.map((x) => ({ id: x.id, name: x.name, deletedAt: x.deletedAt })));
    },
    overview: async (id) => {
      const ses = session(id);
      const lines = live(id).map(toLine);
      const groups = await groupDuplicates(lines, reviewsFor(id));
      return done({
        session: ses,
        stats: computeStats(lines, { groups: groups.length, unreviewed: groups.filter((g) => !g.reviewed).length }),
        recent: [...lines].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
        revision: String(s().revisions[id] ?? 0),
      });
    },
    revision: async (id) => String(s().revisions[id] ?? 0),

    listLines: async (sessionId, q) => {
      session(sessionId);
      const text = (q.q ?? "").normalize("NFKC").toLowerCase();
      const filtered = live(sessionId)
        .filter(
          (l) =>
            (!text || l.skuKey.toLowerCase().includes(text) || l.name.toLowerCase().includes(text)) &&
            (!q.category || (q.category === "__none__" ? l.category === null : l.category === q.category)) &&
            (!q.location || (q.location === "__none__" ? l.location === null : l.location === q.location)) &&
            (q.state === "pending" ? l.quantity === null : q.state === "counted" ? l.quantity !== null : true),
        )
        .sort((a, b) => a.skuKey.localeCompare(b.skuKey) || (a.location ?? "").localeCompare(b.location ?? ""));
      const page = q.page ?? 1;
      const size = q.pageSize ?? 50;
      const result: Page<CountLine> = {
        items: filtered.slice((page - 1) * size, page * size).map(toLine),
        total: filtered.length,
        page,
        pageSize: size,
      };
      return done(result);
    },
    listDeletedLines: async (sessionId) =>
      done(
        s()
          .lines.filter((l) => l.sessionId === sessionId && l.deletedAt)
          .sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? ""))
          .map(toLine),
      ),
    createLine: async (sessionId, raw) => {
      const input = check(createLineInput, raw);
      const existing = s().lines.find((l) => l.sessionId === sessionId && l.clientRequestId === input.clientRequestId);
      if (existing) return done({ line: toLine(existing), sameSku: sameSku(sessionId, existing.sku, existing.id), replayed: true });
      const ses = session(sessionId);
      if (ses.status !== "active") fail(409, ses.status === "exported" ? "session_locked" : "session_not_editable");
      const line: Line = {
        id: uuid(),
        sessionId,
        itemId: input.itemId,
        sku: input.sku,
        skuKey: skuKey(input.sku),
        name: input.name,
        category: input.category,
        location: input.location,
        unit: input.unit,
        quantity: input.quantity,
        note: input.note,
        extra: cleanExtra(input.extra, s().workspace.customFields, null),
        origin: "manual",
        createdById: DEMO_ADMIN_ID,
        createdByName: adminName(),
        countedByName: input.quantity === null ? null : adminName(),
        countedAt: input.quantity === null ? null : now(),
        updatedAt: now(),
        updatedByName: adminName(),
        version: 1,
        deletedAt: null,
        deletedById: null,
        deletedByName: null,
        clientRequestId: input.clientRequestId,
      };
      s().lines.push(line);
      bump(sessionId);
      audit("line.create", "line", line.id, sessionId, { sku: line.sku, quantity: line.quantity });
      return done({ line: toLine(line), sameSku: sameSku(sessionId, line.sku, line.id), replayed: false });
    },
    updateLine: async (id, raw) => {
      const input = check(updateLineInput, raw);
      const line = s().lines.find((l) => l.id === id) ?? fail(404, "line_not_found");
      editable(line.sessionId);
      if (line.deletedAt) fail(409, "line_deleted", { current: toLine(line) });
      if (line.version !== input.expectedVersion) fail(409, "version_conflict", { current: toLine(line) });
      applyLine(line, { ...input, extra: cleanExtra(input.extra, s().workspace.customFields, line.extra) });
      bump(line.sessionId);
      audit("line.update", "line", id, line.sessionId, { sku: line.sku, quantity: line.quantity });
      return done({ line: toLine(line), sameSku: sameSku(line.sessionId, line.sku, line.id), replayed: false });
    },
    deleteLine: async (id, expectedVersion) => {
      const line = s().lines.find((l) => l.id === id) ?? fail(404, "line_not_found");
      editable(line.sessionId);
      if (line.deletedAt) fail(409, "line_deleted");
      if (line.version !== expectedVersion) fail(409, "version_conflict", { current: toLine(line) });
      Object.assign(line, { deletedAt: now(), deletedById: DEMO_ADMIN_ID, deletedByName: adminName(), version: line.version + 1 });
      bump(line.sessionId);
      audit("line.delete", "line", id, line.sessionId, { sku: line.sku });
      return done(toLine(line));
    },
    restoreLine: async (id) => {
      const line = s().lines.find((l) => l.id === id) ?? fail(404, "line_not_found");
      editable(line.sessionId);
      if (!line.deletedAt) fail(409, "not_deleted");
      Object.assign(line, { deletedAt: null, deletedById: null, deletedByName: null, version: line.version + 1, updatedAt: now() });
      bump(line.sessionId);
      audit("line.restore", "line", id, line.sessionId, { sku: line.sku });
      return done(toLine(line));
    },
    lookup: async (sessionId, code) => {
      const key = skuKey(code);
      const item = s().items.find((i) => i.barcode === code.trim()) ?? s().items.find((i) => skuKey(i.sku) === key) ?? null;
      const target = item ? skuKey(item.sku) : key;
      return done({
        code,
        item: item
          ? {
              id: item.id,
              sku: item.sku,
              name: item.name,
              unit: item.unit,
              category: item.categoryName,
              location: item.locationName,
              isActive: item.isActive,
            }
          : null,
        lines: live(sessionId)
          .filter((l) => l.skuKey === target)
          .map(toLine),
      });
    },

    duplicates: async (sessionId) => done(await groupDuplicates(live(sessionId).map(toLine), reviewsFor(sessionId))),
    reviewDuplicate: async (sessionId, input) => {
      editable(sessionId);
      const groups = await groupDuplicates(live(sessionId).map(toLine), reviewsFor(sessionId));
      const group = groups.find((g) => g.skuKey === input.skuKey);
      if (!group || group.signature !== input.signature) fail(409, "duplicate_changed");
      const st = s();
      st.reviews = st.reviews.filter((r) => !(r.sessionId === sessionId && r.skuKey === input.skuKey));
      st.reviews.push({
        sessionId,
        skuKey: input.skuKey,
        signature: input.signature,
        note: input.note,
        reviewedAt: now(),
        reviewedByName: adminName(),
      });
      audit("duplicate.review", "sku", input.skuKey, sessionId, { note: input.note });
      const after = await groupDuplicates(live(sessionId).map(toLine), reviewsFor(sessionId));
      return done(after.find((g) => g.skuKey === input.skuKey) ?? group);
    },

    listExports: async (sessionId) =>
      done(
        s()
          .exports.filter((e) => e.sessionId === sessionId)
          .map(
            (e): ExportRecord => ({
              id: e.id,
              sessionId: e.sessionId,
              kind: e.kind,
              rowCount: e.rowCount,
              createdAt: e.createdAt,
              createdByName: e.createdByName,
              sha256: e.sha256,
            }),
          ),
      ),
    createExport: async (sessionId, kind, expectedVersion) => {
      const ses = session(sessionId);
      if (ses.version !== expectedVersion) fail(409, "version_conflict");
      if (kind === "final" && ses.status !== "closed") fail(409, "session_not_closed");
      if (kind === "draft" && ses.status === "exported") fail(409, "session_locked");
      const snapshot = buildSnapshot({
        kind,
        exportedAt: now(),
        exportedBy: adminName(),
        workspaceName: s().workspace.name,
        session: ses,
        customFields: s().workspace.customFields,
        lines: live(sessionId).map(toLine),
      });
      const record = {
        id: uuid(),
        sessionId,
        kind,
        createdAt: now(),
        createdByName: adminName(),
        snapshot,
        sha256: await sha256Hex(canonicalJson(snapshot)),
        rowCount: snapshot.lines.length,
      };
      s().exports.unshift(record);
      if (kind === "final") Object.assign(ses, { status: "exported", exportedAt: now(), version: ses.version + 1 });
      bump(sessionId);
      audit("export.create", "export", record.id, sessionId, { kind, rows: record.rowCount });
      persist();
      return {
        id: record.id,
        sessionId,
        kind,
        rowCount: record.rowCount,
        createdAt: record.createdAt,
        createdByName: record.createdByName,
        sha256: record.sha256,
      };
    },
    downloadExport: async (exportId, format, bom, loc) => {
      const record = s().exports.find((e) => e.id === exportId) ?? fail(404, "export_not_found");
      const snapshot = record.snapshot as ExportSnapshot;
      if (format === "json") {
        saveBlob(new Blob([renderJson(snapshot)], { type: "application/json" }), exportFileName(snapshot, "json"));
      } else {
        saveBlob(
          new Blob([renderCsv(snapshot, { locale: loc, bom })], { type: "text/csv;charset=utf-8" }),
          exportFileName(snapshot, "csv"),
        );
      }
      audit("export.download", "export", exportId, record.sessionId, { format });
      persist();
    },

    masters: async (kind, includeInactive) =>
      done(
        masterList(kind)
          .filter((m) => includeInactive || m.isActive)
          .sort((a, b) => a.sortOrder - b.sortOrder),
      ),
    createMaster: async (kind, raw) => {
      const { name } = check(masterInput, { name: raw });
      if (kind === "units" && name.length > 20) fail(422, "validation", { name: "too_long" });
      if (masterList(kind).some((m) => m.name.toLowerCase() === name.toLowerCase())) fail(409, "duplicate");
      const entry = ensureMaster(kind, name) as MasterEntry;
      audit("master.create", kind, entry.id, null, { name });
      return done(entry);
    },
    updateMaster: async (kind, id, raw) => {
      const input = check(masterUpdateInput, raw);
      const entry = masterList(kind).find((m) => m.id === id) ?? fail(404, "not_found");
      if (entry.version !== input.expectedVersion) fail(409, "version_conflict");
      if (masterList(kind).some((m) => m.id !== id && m.name.toLowerCase() === input.name.toLowerCase())) fail(409, "duplicate");
      Object.assign(entry, { name: input.name, isActive: input.isActive, version: entry.version + 1 });
      audit("master.update", kind, id, null, { name: input.name, is_active: input.isActive });
      return done(entry);
    },
    reorderMaster: async (kind, ids) => {
      const list = masterList(kind);
      if (ids.length !== list.length) fail(409, "reorder_mismatch");
      ids.forEach((id, i) => {
        const entry = list.find((m) => m.id === id);
        if (entry) entry.sortOrder = (i + 1) * 10;
      });
      audit("master.reorder", kind, null, null);
      return done([...list].sort((a, b) => a.sortOrder - b.sortOrder));
    },
    items: async (q) => {
      const text = (q.q ?? "").normalize("NFKC").toLowerCase();
      const filtered = s()
        .items.filter(
          (i) =>
            (q.includeInactive || i.isActive) &&
            (!text || i.sku.toLowerCase().includes(text) || i.name.toLowerCase().includes(text) || i.barcode === q.q),
        )
        .sort((a, b) => a.sortOrder - b.sortOrder);
      return done({
        items: filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
        total: filtered.length,
        page: q.page,
        pageSize: q.pageSize,
      });
    },
    createItem: async (raw) => {
      const input = check(itemInput, raw);
      if (s().items.some((i) => skuKey(i.sku) === skuKey(input.sku))) fail(409, "duplicate");
      const item: Item = {
        id: uuid(),
        ...input,
        categoryName: s().categories.find((c) => c.id === input.categoryId)?.name ?? null,
        locationName: s().locations.find((c) => c.id === input.locationId)?.name ?? null,
        sortOrder: (s().items.length + 1) * 10,
        version: 1,
      };
      s().items.push(item);
      audit("item.create", "item", item.id, null, { sku: item.sku });
      return done(item);
    },
    updateItem: async (id, raw) => {
      const input = check(itemUpdateInput, raw);
      const item = s().items.find((i) => i.id === id) ?? fail(404, "not_found");
      if (item.version !== input.expectedVersion) fail(409, "version_conflict");
      if (s().items.some((i) => i.id !== id && skuKey(i.sku) === skuKey(input.sku))) fail(409, "duplicate");
      const { expectedVersion: _v, ...values } = input;
      Object.assign(item, values, {
        categoryName: s().categories.find((c) => c.id === input.categoryId)?.name ?? null,
        locationName: s().locations.find((c) => c.id === input.locationId)?.name ?? null,
        version: item.version + 1,
      });
      audit("item.update", "item", id, null, { sku: item.sku });
      return done(item);
    },

    importPreview: async (body): Promise<ImportPreview> => {
      const { parsed, mapping, result } = plan(body);
      return done({
        header: parsed.header,
        mapping,
        plan: result,
        totalRows: result.rows.length,
        fingerprint: fingerprint(planFingerprint(result)),
      });
    },
    importCommit: async (body): Promise<ImportResult> => {
      const { result } = plan(body);
      if (fingerprint(planFingerprint(result)) !== body.fingerprint) fail(409, "preview_stale");
      if (!result.canCommit) fail(422, "import_has_errors");
      for (const name of result.newMasters.categories) ensureMaster("categories", name);
      for (const name of result.newMasters.locations) ensureMaster("locations", name);
      for (const name of result.newMasters.units) ensureMaster("units", name);
      let inserted = 0;
      let updated = 0;
      for (const row of result.rows) {
        const v = row.values;
        if (body.kind === "items" && row.action === "insert") {
          const cat = ensureMaster("categories", v.category);
          const loc = ensureMaster("locations", v.location);
          s().items.push({
            id: uuid(),
            sku: v.sku,
            name: v.name,
            unit: v.unit ?? "",
            categoryId: cat?.id ?? null,
            categoryName: cat?.name ?? null,
            locationId: loc?.id ?? null,
            locationName: loc?.name ?? null,
            barcode: v.barcode,
            note: v.note,
            isActive: true,
            sortOrder: (s().items.length + 1) * 10,
            version: 1,
          });
          inserted += 1;
        } else if (body.kind === "items" && row.action === "update" && row.itemId) {
          const item = s().items.find((i) => i.id === row.itemId);
          if (item) {
            const cat = ensureMaster("categories", v.category);
            const loc = ensureMaster("locations", v.location);
            Object.assign(item, {
              name: v.name,
              unit: v.unit ?? item.unit,
              categoryId: cat?.id ?? item.categoryId,
              categoryName: cat?.name ?? item.categoryName,
              locationId: loc?.id ?? item.locationId,
              locationName: loc?.name ?? item.locationName,
              barcode: v.barcode ?? item.barcode,
              note: v.note ?? item.note,
              version: item.version + 1,
            });
            updated += 1;
          }
        } else if (body.kind === "lines" && row.action === "insert" && body.sessionId) {
          s().lines.push({
            id: uuid(),
            sessionId: body.sessionId,
            itemId: row.itemId,
            sku: v.sku,
            skuKey: skuKey(v.sku),
            name: v.name,
            category: v.category,
            location: v.location,
            unit: v.unit ?? "",
            quantity: v.quantity,
            note: v.note,
            extra: {},
            origin: "import",
            createdById: DEMO_ADMIN_ID,
            createdByName: adminName(),
            countedByName: v.quantity === null ? null : adminName(),
            countedAt: v.quantity === null ? null : now(),
            updatedAt: now(),
            updatedByName: adminName(),
            version: 1,
            deletedAt: null,
            deletedById: null,
            deletedByName: null,
            clientRequestId: null,
          });
          inserted += 1;
        }
      }
      if (body.sessionId) bump(body.sessionId);
      audit("import.commit", "import", null, body.sessionId, { kind: body.kind, inserted, updated });
      persist();
      return {
        jobId: uuid(),
        inserted,
        updated,
        skipped: result.rows.length - inserted - updated,
        errors: result.counts.error,
        newMasters: result.newMasters,
      };
    },

    updateWorkspace: async (raw) => {
      const input = check(workspaceInput, raw);
      const ws = s().workspace;
      if (ws.version !== input.expectedVersion) fail(409, "version_conflict");
      Object.assign(ws, {
        name: input.name,
        defaultLocale: input.defaultLocale,
        retentionDays: input.retentionDays,
        customFields: input.customFields,
        version: ws.version + 1,
      });
      audit("workspace.update", "workspace", "1", null);
      return done(ws);
    },
    updateProfile: async () => fail(400, "demo_unavailable"),
    changePassword: async () => fail(400, "demo_unavailable"),
    users: async () => fail(400, "demo_unavailable"),
    updateUser: async () => fail(400, "demo_unavailable"),
    createInvitation: async () => fail(400, "demo_unavailable"),
    revokeInvitation: async () => fail(400, "demo_unavailable"),
    createPasswordReset: async () => fail(400, "demo_unavailable"),
    audit: async (q) =>
      done({
        // Same filter semantics as the server: prefix match (e.g. "session" → "session.close").
        items: s()
          .audit.filter((a) => !q.action || a.action.startsWith(q.action))
          .map((a) => ({ ...a })),
        nextBefore: null,
      }),
    verifyAudit: async () => fail(400, "demo_unavailable"),
    downloadBackup: async () => fail(400, "demo_unavailable"),
    logout: async () => undefined,
  };
  return port;
}
