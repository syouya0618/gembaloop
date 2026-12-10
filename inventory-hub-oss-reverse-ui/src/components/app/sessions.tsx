"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@/client/api.ts";
import { useApp } from "@/client/app-context.tsx";
import { useResource } from "@/client/hooks.ts";
import type { CountSession, SessionListEntry } from "@/domain/api.ts";
import { sessionActions } from "@/domain/permissions.ts";
import { formatDate, formatDateTime } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import {
  ConfirmDialog,
  Dialog,
  Empty,
  ErrorBox,
  errorText,
  Field,
  fieldErrors,
  Loading,
  Notice,
  PageHead,
  Pill,
  useToast,
} from "../ui.tsx";
import { statusPill } from "./lines-table.tsx";

type DialogKind = null | "create" | "edit" | "close" | "final" | "delete" | "purge";

export function SessionsScreen() {
  const app = useApp();
  const { t, port, me, current, sessions, locale, workspace, revision } = app;
  const toast = useToast();
  const params = useSearchParams();
  const [dialog, setDialog] = useState<DialogKind>(params.get("new") === "1" && me.role === "admin" ? "create" : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = me.role === "admin";
  const deleted = useResource(
    () => (isAdmin ? port.listSessions(true).then((all) => all.filter((s) => s.deletedAt)) : Promise.resolve([])),
    [isAdmin, revision, port],
  );
  const exportsRes = useResource(() => (current ? port.listExports(current.id) : Promise.resolve([])), [current?.id, revision, port]);
  const actions = current ? sessionActions(me.role, current.status) : null;

  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast(success);
      setDialog(null);
      app.bump();
      deleted.reload();
      exportsRes.reload();
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  const open = (kind: DialogKind) => {
    setError(null);
    setDialog(kind);
  };

  if (!app.sessionsLoaded) return <Loading label={t("common.loading")} />;

  return (
    <>
      <PageHead
        caps={t("sessions.caps")}
        title={t("sessions.title")}
        sub={t("sessions.subtitle")}
        actions={
          isAdmin ? (
            <button type="button" className="primary" onClick={() => open("create")}>
              <Icon name="plus" />
              {t("sessions.newSession")}
            </button>
          ) : undefined
        }
      />
      <Notice icon="shield">
        <b>{t("sessions.notice")}</b>
        <br />
        {t("sessions.notice2")}
      </Notice>

      {current && actions && (
        <div className="panel" data-testid="current-session">
          <div className="panelhead">
            <h2>{t("sessions.current")}</h2>
            {statusPill(t, current.status)}
          </div>
          <div className="sessionrow current">
            <div>
              <h3>{current.name}</h3>
              <small>
                {t("sessions.lines", { total: current.lineCount, counted: current.countedCount })} ·{" "}
                {current.dueDate ? t("dashboard.due", { date: formatDate(locale, current.dueDate) }) : t("dashboard.noDue")}
              </small>
            </div>
            <div className="actions">
              {actions.rename && (
                <button type="button" onClick={() => open("edit")}>
                  <Icon name="edit" />
                  {t("sessions.edit")}
                </button>
              )}
              {actions.reopen && (
                <button
                  type="button"
                  onClick={() => void run(() => port.reopenSession(current.id, current.version), t("sessions.reopened"))}
                  disabled={busy}
                >
                  <Icon name="refresh" />
                  {t("sessions.reopen")}
                </button>
              )}
              {actions.close && (
                <button type="button" className="primary" onClick={() => open("close")}>
                  <Icon name="check" />
                  {t("sessions.close")}
                </button>
              )}
              {actions.exportFinal && (
                <button type="button" className="primary" onClick={() => open("final")}>
                  <Icon name="download" />
                  {t("sessions.exportFinal")}
                </button>
              )}
            </div>
          </div>
          <div className="panelbody">
            <div className="panelhead" style={{ padding: "14px 0 8px" }}>
              <div>
                <h3>{t("sessions.exportsTitle")}</h3>
                <p>{current.status === "active" ? t("sessions.finalHint") : current.status === "closed" ? t("sessions.draftHint") : ""}</p>
              </div>
              {actions.exportDraft && (
                <button
                  type="button"
                  className="small"
                  disabled={busy}
                  onClick={() => void run(() => port.createExport(current.id, "draft", current.version), t("sessions.draftDone"))}
                >
                  <Icon name="download" />
                  {t("sessions.exportDraft")}
                </button>
              )}
            </div>
            {error && !dialog && <ErrorBox text={error} />}
            {exportsRes.data && exportsRes.data.length === 0 && <p className="muted tiny">{t("sessions.exportsEmpty")}</p>}
            {(exportsRes.data ?? []).map((e) => (
              <div key={e.id} className="sessionrow" data-testid="export-row" data-kind={e.kind}>
                <div>
                  <Pill kind={e.kind === "final" ? "ok" : ""}>
                    {e.kind === "final" ? t("sessions.kindFinal") : t("sessions.kindDraft")}
                  </Pill>{" "}
                  <small>
                    {t("sessions.exportMeta", {
                      rows: e.rowCount,
                      date: formatDateTime(locale, e.createdAt),
                      name: e.createdByName ?? "—",
                    })}
                  </small>
                  <div className="mono muted tiny" title="SHA-256">
                    {e.sha256.slice(0, 16)}…
                  </div>
                </div>
                {(e.kind === "final" || isAdmin) && (
                  <div className="actions">
                    <button type="button" className="small" onClick={() => void download(e.id, "csv", true)}>
                      <Icon name="download" />
                      {t("sessions.downloadCsv")}
                    </button>
                    <button type="button" className="small" onClick={() => void download(e.id, "csv", false)}>
                      {t("sessions.downloadCsvPlain")}
                    </button>
                    <button type="button" className="small" onClick={() => void download(e.id, "json", false)}>
                      {t("sessions.downloadJson")}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="panel" style={{ marginTop: 14 }}>
        <div className="panelhead">
          <h2>{t("sessions.history")}</h2>
        </div>
        {sessions.length === 0 && <Empty icon="clip" title={t("sessions.empty")} />}
        {sessions.map((s) => (
          <SessionRow key={s.id} session={s} selected={s.id === current?.id} onSelect={() => app.selectSession(s.id)} />
        ))}
      </div>

      {isAdmin && (deleted.data ?? []).length > 0 && (
        <div className="panel" style={{ marginTop: 14 }}>
          <div className="panelhead">
            <h2>{t("sessions.deletedList")}</h2>
            <button type="button" className="small danger" onClick={() => open("purge")}>
              <Icon name="trash" />
              {t("sessions.purge")}
            </button>
          </div>
          {(deleted.data ?? []).map((s) => {
            const until = new Date(new Date(s.deletedAt ?? 0).getTime() + workspace.retentionDays * 86_400_000);
            const expired = until.getTime() < Date.now();
            return (
              <div className="sessionrow" key={s.id}>
                <div>
                  <h3>{s.name}</h3>
                  <small>
                    {t("status.deleted")} · {formatDateTime(locale, s.deletedAt)} · {s.deleteReason}
                    <br />
                    {expired ? t("sessions.expired") : t("sessions.restoreUntil", { date: formatDateTime(locale, until.toISOString()) })}
                  </small>
                </div>
                {!expired && (
                  <button
                    type="button"
                    onClick={() => void run(() => port.restoreSession(s.id), t("sessions.restoredDone"))}
                    disabled={busy}
                  >
                    <Icon name="refresh" />
                    {t("common.restore")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {dialog === "create" && (
        <SessionForm
          title={t("sessions.newSession")}
          busy={busy}
          error={error}
          onCancel={() => setDialog(null)}
          onSubmit={(values) =>
            run(async () => {
              const created = await port.createSession(values);
              app.selectSession(created.id);
            }, t("sessions.created"))
          }
          showPrepare
        />
      )}
      {dialog === "edit" && current && (
        <SessionForm
          title={t("sessions.editTitle")}
          initial={current}
          busy={busy}
          error={error}
          onCancel={() => setDialog(null)}
          onSubmit={(values) =>
            run(
              () =>
                port.updateSession(current.id, {
                  name: values.name,
                  dueDate: values.dueDate,
                  note: values.note,
                  expectedVersion: current.version,
                }),
              t("sessions.updated"),
            )
          }
        />
      )}
      {dialog === "close" && current && (
        <CloseDialog
          session={current}
          busy={busy}
          error={error}
          onCancel={() => setDialog(null)}
          onConfirm={(ack) => run(() => port.closeSession(current.id, current.version, ack), t("sessions.closed"))}
        />
      )}
      <ConfirmDialog
        open={dialog === "final"}
        title={t("sessions.finalTitle")}
        confirmLabel={t("sessions.exportFinal")}
        cancelLabel={t("common.cancel")}
        busy={busy}
        error={error}
        onCancel={() => setDialog(null)}
        onConfirm={() => current && void run(() => port.createExport(current.id, "final", current.version), t("sessions.finalDone"))}
      >
        <p>{t("sessions.finalBody")}</p>
        {current && <p className="mono">{t("sessions.lines", { total: current.lineCount, counted: current.countedCount })}</p>}
      </ConfirmDialog>
      {dialog === "delete" && current && (
        <DeleteDialog
          session={current}
          busy={busy}
          error={error}
          onCancel={() => setDialog(null)}
          onConfirm={(confirmName, reason) =>
            run(() => port.deleteSession(current.id, { confirmName, reason, expectedVersion: current.version }), t("sessions.deletedDone"))
          }
        />
      )}
      {dialog === "purge" && (
        <PurgeDialog
          onClose={() => setDialog(null)}
          onDone={() => {
            app.bump();
            deleted.reload();
          }}
        />
      )}
      {current && actions?.remove && (
        <p style={{ marginTop: 18 }}>
          <button type="button" className="danger small" onClick={() => open("delete")}>
            <Icon name="trash" />
            {t("sessions.delete")}: {current.name}
          </button>
        </p>
      )}
    </>
  );

  async function download(id: string, format: "csv" | "json", bom: boolean) {
    try {
      await port.downloadExport(id, format, bom, locale);
    } catch (err) {
      toast(errorText(t, err), "error");
    }
  }
}

function SessionRow({ session, selected, onSelect }: { session: SessionListEntry; selected: boolean; onSelect: () => void }) {
  const { t, locale } = useApp();
  return (
    <div className={`sessionrow ${selected ? "current" : ""}`} data-testid="session-row">
      <div>
        <h3>{session.name}</h3>
        <small>
          {t("sessions.lines", { total: session.lineCount, counted: session.countedCount })} ·{" "}
          {t("sessions.createdMeta", { date: formatDateTime(locale, session.createdAt), name: session.createdByName ?? "—" })}
        </small>
      </div>
      <div className="actions">
        {statusPill(t, session.status)}
        {selected ? (
          <span className="pill ok">
            <Icon name="check" /> {t("sessions.selected")}
          </span>
        ) : (
          <button type="button" className="small" onClick={onSelect}>
            {t("sessions.select")}
          </button>
        )}
      </div>
    </div>
  );
}

function SessionForm({
  title,
  initial,
  busy,
  error,
  onCancel,
  onSubmit,
  showPrepare = false,
}: {
  title: string;
  initial?: CountSession;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (values: { name: string; dueDate: string | null; note: string | null; prepare: "none" | "items" }) => void;
  showPrepare?: boolean;
}) {
  const { t } = useApp();
  const [name, setName] = useState(initial?.name ?? "");
  const [due, setDue] = useState(initial?.dueDate ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [prepare, setPrepare] = useState(true);
  return (
    <Dialog
      open
      title={title}
      onClose={onCancel}
      closeLabel={t("common.close")}
      footer={
        <>
          <button type="button" onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !name.trim()}
            onClick={() =>
              onSubmit({
                name: name.trim(),
                dueDate: due || null,
                note: note.trim() || null,
                prepare: showPrepare && prepare ? "items" : "none",
              })
            }
          >
            <Icon name="check" />
            {t("common.save")}
          </button>
        </>
      }
    >
      {error && <ErrorBox text={error} />}
      <div className="formgrid">
        <Field label={t("sessions.formName")} required requiredLabel={t("common.required")} full>
          <input
            className="field"
            value={name}
            placeholder={t("sessions.formNamePlaceholder")}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
          />
        </Field>
        <Field label={t("sessions.formDue")} full>
          <input className="field" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field label={t("sessions.formNote")} full>
          <textarea className="field" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
        {showPrepare && (
          <div className="full">
            <label className="check">
              <input type="checkbox" checked={prepare} onChange={(e) => setPrepare(e.target.checked)} />
              {t("sessions.formPrepare")}
            </label>
            <span className="fieldhint">{t("sessions.formPrepareHint")}</span>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function CloseDialog({
  session,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  session: SessionListEntry;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (ack: boolean) => void;
}) {
  const { t, port } = useApp();
  const overview = useResource(() => port.overview(session.id), [session.id, port]);
  const [ack, setAck] = useState(false);
  const pending = overview.data?.stats.pending ?? 0;
  const dups = overview.data?.stats.unreviewedDuplicateGroups ?? 0;
  return (
    <ConfirmDialog
      open
      title={t("sessions.closeTitle")}
      confirmLabel={t("sessions.close")}
      cancelLabel={t("common.cancel")}
      busy={busy || (!overview.data && !overview.error)}
      confirmDisabled={!overview.data || (pending > 0 && !ack)}
      error={error ?? (overview.error ? errorText(t, overview.error) : null)}
      onCancel={onCancel}
      onConfirm={() => onConfirm(ack)}
    >
      <p>{t("sessions.closeBody")}</p>
      {!overview.data && !overview.error && <Loading label={t("common.loading")} />}
      {pending > 0 && (
        <Notice icon="clock" kind="warn">
          <b>{t("sessions.closePending", { n: pending })}</b>
          <label className="check">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            {t("sessions.closeAck")}
          </label>
        </Notice>
      )}
      {dups > 0 && (
        <Notice icon="layers" kind="warn">
          {t("sessions.closeDuplicates", { n: dups })}
        </Notice>
      )}
    </ConfirmDialog>
  );
}

function DeleteDialog({
  session,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  session: SessionListEntry;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (confirmName: string, reason: string) => void;
}) {
  const { t, workspace } = useApp();
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      open
      danger
      title={t("sessions.deleteTitle")}
      confirmLabel={t("common.delete")}
      cancelLabel={t("common.cancel")}
      busy={busy}
      error={error}
      confirmDisabled={name.trim() !== session.name || !reason.trim()}
      onCancel={onCancel}
      onConfirm={() => onConfirm(name, reason.trim())}
    >
      <p>{t("sessions.deleteBody", { days: workspace.retentionDays })}</p>
      <div className="formgrid">
        <Field label={t("sessions.deleteConfirm", { name: session.name })} full>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        <Field label={t("sessions.deleteReason")} required requiredLabel={t("common.required")} full>
          <textarea className="field" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </Field>
      </div>
    </ConfirmDialog>
  );
}

function PurgeDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t, port, workspace, locale } = useApp();
  const toast = useToast();
  const preview = useResource(() => port.purgeExpired(true), [port]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = preview.data ?? [];
  return (
    <ConfirmDialog
      open
      danger
      title={t("sessions.purgeTitle")}
      confirmLabel={t("common.delete")}
      cancelLabel={t("common.cancel")}
      busy={busy || preview.loading}
      confirmDisabled={list.length === 0}
      error={error ?? (preview.error ? errorText(t, preview.error) : null)}
      onCancel={onClose}
      onConfirm={async () => {
        setBusy(true);
        try {
          const removed = await port.purgeExpired(false);
          toast(t("sessions.purged", { n: removed.length }));
          onDone();
          onClose();
        } catch (err) {
          setError(err instanceof ApiError ? errorText(t, err) : errorText(t, err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>{t("sessions.purgeBody", { days: workspace.retentionDays })}</p>
      {list.length === 0 ? (
        <p className="muted">{t("sessions.purgeNone")}</p>
      ) : (
        <>
          <p>
            <b>{t("sessions.purgeList", { n: list.length })}</b>
          </p>
          <ul>
            {list.map((s) => (
              <li key={s.id}>
                {s.name} <span className="muted tiny">({formatDateTime(locale, s.deletedAt)})</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </ConfirmDialog>
  );
}

export { fieldErrors };
