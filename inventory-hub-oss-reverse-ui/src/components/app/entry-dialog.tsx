"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, NetworkError } from "@/client/api.ts";
import { type EntryRequest, useApp } from "@/client/app-context.tsx";
import { replayOutcome } from "@/client/entry-replay.ts";
import { useDebounced } from "@/client/hooks.ts";
import type { LineInput } from "@/client/port.ts";
import type { CountLine, Item, LookupResult, MasterEntry } from "@/domain/api.ts";
import { canAddLine, canDeleteLine, canEditLine } from "@/domain/permissions.ts";
import { createLineInput, issuesToFields, updateLineInput } from "@/domain/validation.ts";
import { formatDateTime } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import { ConfirmDialog, Dialog, ErrorBox, errorText, Field, fieldErrors, Notice, useToast } from "../ui.tsx";

interface FormState {
  itemId: string | null;
  sku: string;
  name: string;
  category: string;
  location: string;
  unit: string;
  quantity: string;
  note: string;
  extra: Record<string, string>;
}

const CONTINUOUS_KEY = "inventory-hub-continuous-entry";

const BLANK: FormState = { itemId: null, sku: "", name: "", category: "", location: "", unit: "", quantity: "", note: "", extra: {} };

function fromLine(line: CountLine): FormState {
  return {
    itemId: line.itemId,
    sku: line.sku,
    name: line.name,
    category: line.category ?? "",
    location: line.location ?? "",
    unit: line.unit,
    quantity: line.quantity === null ? "" : String(line.quantity),
    note: line.note ?? "",
    extra: { ...line.extra },
  };
}

/**
 * Form → API input.
 * - New lines: only currently configured custom fields with a value.
 * - Edits: every custom field the form holds, including empty strings (= clear). Keys this tab does not know are
 *   kept by the server, so a tab with older workspace settings never erases another user's value.
 */
function toInput(f: FormState, fieldKeys: string[], mode: "create" | "update"): LineInput {
  const q = f.quantity.trim().normalize("NFKC");
  return {
    itemId: f.itemId,
    sku: f.sku,
    name: f.name,
    category: f.category || null,
    location: f.location || null,
    unit: f.unit,
    quantity: q === "" ? null : /^\d+$/.test(q) ? Number(q) : Number.NaN,
    note: f.note || null,
    extra:
      mode === "create"
        ? Object.fromEntries(Object.entries(f.extra).filter(([k, v]) => fieldKeys.includes(k) && v.trim() !== ""))
        : { ...f.extra },
  };
}

function newRequestId(): string {
  return globalThis.crypto.randomUUID();
}

export function EntryDialog({
  request,
  onClose,
  onOpenScanner,
}: {
  request: EntryRequest;
  onClose: () => void;
  onOpenScanner: () => void;
}) {
  const app = useApp();
  const { t, port, me, current, workspace, locale } = app;
  const toast = useToast();
  const [line, setLine] = useState<CountLine | null>(request.line ?? null);
  const status = current?.status ?? "exported";
  const isNew = !line;
  const editable = isNew ? canAddLine(me.role, status) : canEditLine(me.role, status) && !line?.deletedAt;
  // The form is initialised once; later changes of the line (load latest / open existing) set it explicitly.
  const [initial] = useState<FormState>(() => (request.line ? fromLine(request.line) : { ...BLANK, ...prefillToForm(request.prefill) }));
  const [form, setForm] = useState<FormState>(initial);
  const [baseline, setBaseline] = useState<FormState>(initial);
  const [requestId, setRequestId] = useState(newRequestId);
  const [continuous, setContinuous] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState<CountLine | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [masters, setMasters] = useState<{ categories: MasterEntry[]; locations: MasterEntry[]; units: MasterEntry[] } | null>(null);
  const [candidates, setCandidates] = useState<Item[]>([]);
  const [showCandidates, setShowCandidates] = useState(false);
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const skuRef = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);
  const debouncedSku = useDebounced(form.sku, 250);

  useEffect(() => {
    try {
      setContinuous(globalThis.localStorage?.getItem(CONTINUOUS_KEY) === "1");
    } catch {
      // ignore
    }
    Promise.all([port.masters("categories", false), port.masters("locations", false), port.masters("units", false)]).then(
      ([categories, locations, units]) => {
        setMasters({ categories, locations, units });
        setForm((f) => (f.unit ? f : { ...f, unit: units[0]?.name ?? "" }));
        setBaseline((b) => (b.unit ? b : { ...b, unit: units[0]?.name ?? "" }));
      },
      () => setMasters({ categories: [], locations: [], units: [] }),
    );
  }, [port]);

  // Item master candidates while typing a SKU / name (new lines only).
  useEffect(() => {
    if (!isNew || !showCandidates || debouncedSku.trim().length < 1) {
      setCandidates([]);
      return;
    }
    let cancelled = false;
    port.items({ q: debouncedSku.trim(), includeInactive: false, page: 1, pageSize: 8 }).then(
      (page) => {
        if (!cancelled) setCandidates(page.items);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [debouncedSku, isNew, showCandidates, port]);

  // A scanned code arrives (request.scan is a fresh number per scan): look it up and prefill from the item master.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per scan event, not when other values change
  useEffect(() => {
    const code = request.prefill?.sku;
    if (!request.scan || !code || !current) return;
    port.lookup(current.id, code).then(
      (result) => {
        setLookup(result);
        if (result.item) {
          const item = result.item;
          setForm((f) => ({
            ...f,
            itemId: item.id,
            sku: item.sku,
            name: item.name,
            unit: item.unit,
            category: item.category ?? f.category,
            location: f.location || (item.location ?? ""),
          }));
          toast(t("scanner.detected", { code }));
        } else {
          setForm((f) => ({ ...f, sku: code, itemId: null }));
          toast(t("scanner.noMatch", { code }), "warn");
        }
      },
      (err: unknown) => setError(errorText(t, err)),
    );
  }, [request.scan]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      const { [key]: _removed, ...rest } = e;
      return rest;
    });
  };

  const pick = (item: Item) => {
    setForm((f) => ({
      ...f,
      itemId: item.id,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      category: item.categoryName ?? f.category,
      location: f.location || (item.locationName ?? ""),
    }));
    setShowCandidates(false);
    if (current) port.lookup(current.id, item.sku).then(setLookup, () => undefined);
  };

  const step = (delta: number) => {
    // "−" on a line that is not counted yet must not turn "not counted" into a counted 0.
    if (delta < 0 && form.quantity.trim() === "") return;
    const n = Number(form.quantity.normalize("NFKC"));
    const base = Number.isFinite(n) && form.quantity.trim() !== "" ? n : 0;
    set("quantity", String(Math.max(0, base + delta)));
  };

  const requestClose = () => {
    if (dirty && editable && !saving) setConfirmClose(true);
    else onClose();
  };

  const save = async (overrideVersion?: number) => {
    if (!current) return;
    setError(null);
    const input = toInput(
      form,
      app.workspace.customFields.map((f) => f.key),
      isNew ? "create" : "update",
    );
    const parsed = isNew
      ? createLineInput.safeParse({ ...input, clientRequestId: requestId })
      : updateLineInput.safeParse({ ...input, expectedVersion: overrideVersion ?? line?.version ?? 1 });
    if (!parsed.success) {
      const issues = issuesToFields(parsed.error);
      setErrors(
        Object.fromEntries(
          Object.entries(issues).map(([k, v]) => [k, t(`fields.${v}`) === `fields.${v}` ? t("fields.invalid") : t(`fields.${v}`)]),
        ),
      );
      return;
    }
    if (!app.online && port.mode === "live") {
      setError(t("entry.offlineNow"));
      return;
    }
    setSaving(true);
    try {
      const result = isNew
        ? await port.createLine(current.id, { ...input, clientRequestId: requestId })
        : await port.updateLine((line as CountLine).id, { ...input, expectedVersion: overrideVersion ?? (line as CountLine).version });
      app.bump();
      setConflict(null);
      if (result.replayed) {
        // Compare with the validated (trimmed) values, exactly as the server stored them.
        const outcome = replayOutcome(parsed.data, result.line);
        if (outcome.kind === "deleted") {
          setError(t("entry.lineDeletedConflict"));
          return;
        }
        if (outcome.kind !== "saved") {
          // Edit against version 1 (this user's own create): a plain Save can then never overwrite someone else's
          // change — it gets the normal version conflict instead.
          setLine(outcome.base);
          setBaseline(fromLine(outcome.base));
          if (outcome.kind === "conflict") setConflict(outcome.theirs);
          else setError(t("entry.replayedChanged"));
          return;
        }
      }
      if (result.replayed) toast(t("entry.replayed"), "warn");
      else if (result.sameSku > 0) toast(t("entry.savedDuplicate", { n: result.sameSku }), "warn");
      else toast(isNew && continuous ? t("entry.savedNext") : t("entry.saved"));
      if (isNew && continuous) {
        const next: FormState = { ...BLANK, category: form.category, location: form.location, unit: form.unit, extra: {} };
        setForm(next);
        setBaseline(next);
        setRequestId(newRequestId());
        setLookup(null);
        setTimeout(() => skuRef.current?.focus(), 0);
      } else {
        onClose();
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "version_conflict" && err.details?.current) {
        setConflict(err.details.current as CountLine);
      } else if (err instanceof ApiError && err.code === "line_deleted") {
        setError(t("entry.lineDeletedConflict"));
      } else if (err instanceof NetworkError) {
        setError(t(err.timedOut ? "entry.timeoutUnknown" : "entry.networkFail"));
      } else {
        setErrors(fieldErrors(t, err));
        setError(errorText(t, err));
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!line) return;
    setSaving(true);
    try {
      await port.deleteLine(line.id, line.version);
      app.bump();
      toast(t("entry.deleted"));
      onClose();
    } catch (err) {
      setConfirmDelete(false);
      if (err instanceof ApiError && err.code === "version_conflict" && err.details?.current) setConflict(err.details.current as CountLine);
      else setError(err instanceof NetworkError ? t("entry.networkFail") : errorText(t, err));
    } finally {
      setSaving(false);
    }
  };

  if (!current) {
    return (
      <Dialog open title={t("entry.titleNew")} onClose={onClose} closeLabel={t("common.close")}>
        <Notice icon="clip">{t("dashboard.noSessionTitle")}</Notice>
      </Dialog>
    );
  }

  const title = isNew ? t("entry.titleNew") : editable ? t("entry.titleEdit") : t("entry.titleView");
  const masterOptions = (list: MasterEntry[] | undefined, value: string) => {
    const names = (list ?? []).map((m) => m.name);
    return value && !names.includes(value) ? [value, ...names] : names;
  };
  const conflictRows = conflict
    ? (
        [
          ["sku", t("entry.sku"), conflict.sku, form.sku],
          ["name", t("entry.name"), conflict.name, form.name],
          ["category", t("entry.category"), conflict.category ?? "", form.category],
          ["location", t("entry.location"), conflict.location ?? "", form.location],
          [
            "quantity",
            t("entry.quantity"),
            conflict.quantity === null ? t("entry.notCounted") : String(conflict.quantity),
            form.quantity === "" ? t("entry.notCounted") : form.quantity,
          ],
          ["unit", t("entry.unit"), conflict.unit, form.unit],
          ["note", t("entry.note"), conflict.note ?? "", form.note],
          ...workspace.customFields.map(
            (f) => [`extra.${f.key}`, f.label, conflict.extra[f.key] ?? "", (form.extra[f.key] ?? "").trim()] as const,
          ),
        ] as const
      ).filter(([, , theirs, mine]) => theirs !== mine)
    : [];
  const otherLines = (lookup?.lines ?? []).filter((l) => l.id !== line?.id);

  return (
    <>
      <Dialog
        open
        title={title}
        onClose={requestClose}
        closeLabel={t("common.close")}
        testId="entry-dialog"
        footer={
          <>
            {!isNew && editable && canDeleteLine(me.role, status) && (
              <button type="button" className="danger spacer" onClick={() => setConfirmDelete(true)} disabled={saving}>
                <Icon name="trash" />
                {t("entry.deleteLine")}
              </button>
            )}
            <button type="button" onClick={requestClose}>
              {t("common.close")}
            </button>
            {editable && (
              <button type="button" className="primary" onClick={() => void save()} disabled={saving} aria-busy={saving}>
                <Icon name="check" />
                {saving ? t("common.saving") : t("common.save")}
              </button>
            )}
          </>
        }
      >
        <form
          className="formgrid"
          onSubmit={(e) => {
            e.preventDefault();
            if (editable) void save();
          }}
          noValidate
        >
          {error && (
            <div className="full">
              <ErrorBox text={error} onRetry={() => void save()} retryLabel={t("common.retry")} />
            </div>
          )}
          {conflict && (
            <div className="full conflict" role="alert">
              <b>{t("entry.conflictTitle")}</b>
              <div className="fieldhint">{t("entry.conflictBody")}</div>
              <dl>
                <dt>{t("entry.conflictField")}</dt>
                <dt>{t("entry.conflictTheirs")}</dt>
                <dt>{t("entry.conflictMine")}</dt>
                {conflictRows.map(([key, label, theirs, mine]) => (
                  <div key={key} style={{ display: "contents" }}>
                    <dd>{label}</dd>
                    <dd className="mono">{theirs || "—"}</dd>
                    <dd className="mono">{mine || "—"}</dd>
                  </div>
                ))}
              </dl>
              <div className="actions">
                <button
                  type="button"
                  onClick={() => {
                    setLine(conflict);
                    const next = fromLine(conflict);
                    setForm(next);
                    setBaseline(next);
                    setConflict(null);
                  }}
                >
                  <Icon name="refresh" />
                  {t("entry.loadLatest")}
                </button>
                <button type="button" className="primary" onClick={() => void save(conflict.version)} disabled={saving}>
                  {t("entry.overwrite")}
                </button>
              </div>
            </div>
          )}
          {!editable && (
            <div className="full">
              <Notice icon="lock">
                {me.role === "viewer"
                  ? t("count.readOnlyViewer")
                  : status === "exported"
                    ? t("count.readOnlyExported")
                    : status === "closed"
                      ? t("count.readOnlyClosed")
                      : t("entry.readOnly")}
              </Notice>
            </div>
          )}
          {editable && (
            <div className="full scanbox">
              <Icon name="scan" />
              <div>
                <b>{t("entry.scanTitle")}</b>
                <small>{t("entry.scanHint")}</small>
              </div>
              <button type="button" className="small" onClick={onOpenScanner}>
                <Icon name="camera" />
                {t("entry.scanButton")}
              </button>
            </div>
          )}
          <div className="suggest">
            <Field label={t("entry.sku")} required requiredLabel={t("common.required")} error={errors.sku}>
              <input
                ref={skuRef}
                className="field mono"
                value={form.sku}
                placeholder={t("entry.skuPlaceholder")}
                disabled={!editable}
                autoComplete="off"
                aria-invalid={Boolean(errors.sku)}
                role="combobox"
                aria-controls="sku-candidates"
                aria-autocomplete="list"
                aria-expanded={showCandidates && candidates.length > 0}
                onFocus={() => isNew && setShowCandidates(true)}
                onBlur={() => setTimeout(() => setShowCandidates(false), 150)}
                onChange={(e) => {
                  set("sku", e.target.value);
                  set("itemId", null);
                  setShowCandidates(true);
                }}
                onKeyDown={(e) => {
                  // Escape first closes an open suggestion list; only the next Escape closes the dialog.
                  if (e.key === "Escape" && showCandidates && candidates.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowCandidates(false);
                  }
                }}
              />
            </Field>
            {showCandidates && candidates.length > 0 && (
              <ul id="sku-candidates" aria-label={t("entry.candidates")}>
                {candidates.map((c) => (
                  <li key={c.id}>
                    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c)}>
                      <span className="mono">{c.sku}</span>
                      <span>{c.name}</span>
                      <span className="muted tiny">
                        {c.unit}
                        {c.locationName ? ` · ${c.locationName}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Field label={t("entry.name")} required requiredLabel={t("common.required")} error={errors.name}>
            <input
              className="field"
              value={form.name}
              placeholder={t("entry.namePlaceholder")}
              disabled={!editable}
              aria-invalid={Boolean(errors.name)}
              onChange={(e) => set("name", e.target.value)}
            />
          </Field>
          {otherLines.length > 0 && (
            <div className="full">
              <Notice icon="layers" kind="warn">
                {t("entry.existingLines", {
                  n: otherLines.length,
                  locations: otherLines.map((l) => l.location ?? t("dashboard.noLocation")).join(", "),
                })}{" "}
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => {
                    const target = otherLines[0] as CountLine;
                    setLine(target);
                    const next = fromLine(target);
                    setForm(next);
                    setBaseline(next);
                    setLookup(null);
                  }}
                >
                  {t("entry.openExisting")}
                </button>
              </Notice>
            </div>
          )}
          <Field label={t("entry.category")} error={errors.category}>
            <select value={form.category} disabled={!editable} onChange={(e) => set("category", e.target.value)}>
              <option value="">{t("common.none")}</option>
              {masterOptions(masters?.categories, form.category).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("entry.location")} error={errors.location}>
            <select value={form.location} disabled={!editable} onChange={(e) => set("location", e.target.value)}>
              <option value="">{t("common.none")}</option>
              {masterOptions(masters?.locations, form.location).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <div className="label">
            <span id="qty-label">{t("entry.quantity")}</span>
            <fieldset className="stepper" aria-labelledby="qty-label">
              <button type="button" disabled={!editable} onClick={() => step(-1)} aria-label={t("entry.minus")}>
                −
              </button>
              <input
                className="field mono"
                inputMode="numeric"
                pattern="[0-9]*"
                value={form.quantity}
                placeholder={t("entry.notCounted")}
                disabled={!editable}
                aria-labelledby="qty-label"
                aria-invalid={Boolean(errors.quantity)}
                aria-describedby="qty-hint"
                onChange={(e) => set("quantity", e.target.value.replace(/[^\d０-９]/g, ""))}
              />
              <button type="button" disabled={!editable} onClick={() => step(1)} aria-label={t("entry.plus")}>
                +
              </button>
            </fieldset>
            {editable && (
              <div className="quicknum">
                <button type="button" className="small" onClick={() => set("quantity", "0")}>
                  {t("entry.setZero")}
                </button>
                {[5, 10, 100].map((n) => (
                  <button key={n} type="button" className="small" onClick={() => step(n)}>
                    +{n}
                  </button>
                ))}
                {form.quantity !== "" && (
                  <button type="button" className="small" onClick={() => set("quantity", "")}>
                    {t("entry.clear")}
                  </button>
                )}
              </div>
            )}
            <div className="fieldhint" id="qty-hint">
              {t("entry.zeroHint")}
            </div>
            {errors.quantity && (
              <div className="fielderror" role="alert">
                {errors.quantity}
              </div>
            )}
          </div>
          <Field
            label={t("entry.unit")}
            required
            requiredLabel={t("common.required")}
            error={errors.unit ?? (masters && masters.units.length === 0 && !form.unit ? t("entry.noUnits") : undefined)}
          >
            <select
              value={form.unit}
              disabled={!editable}
              onChange={(e) => set("unit", e.target.value)}
              aria-invalid={Boolean(errors.unit)}
            >
              {masterOptions(masters?.units, form.unit).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          {workspace.customFields.map((f) => (
            <Field key={f.key} label={f.label} error={errors[`extra.${f.key}`]}>
              <input
                className="field"
                value={form.extra[f.key] ?? ""}
                disabled={!editable}
                onChange={(e) => set("extra", { ...form.extra, [f.key]: e.target.value })}
              />
            </Field>
          ))}
          <Field label={t("entry.note")} full error={errors.note}>
            <textarea className="field" rows={2} value={form.note} disabled={!editable} onChange={(e) => set("note", e.target.value)} />
          </Field>
          {line && (
            <div className="full fieldhint">
              {t("entry.meta", { created: line.createdByName ?? "—", updated: formatDateTime(locale, line.updatedAt) })}
              {line.countedByName &&
                ` · ${t("entry.countedMeta", { name: line.countedByName, time: formatDateTime(locale, line.countedAt) })}`}
            </div>
          )}
          {isNew && editable && (
            <label className="full check">
              <input
                type="checkbox"
                checked={continuous}
                onChange={(e) => {
                  setContinuous(e.target.checked);
                  try {
                    globalThis.localStorage?.setItem(CONTINUOUS_KEY, e.target.checked ? "1" : "0");
                  } catch {
                    // ignore
                  }
                }}
              />
              {t("entry.continuous")}
            </label>
          )}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
      </Dialog>
      <ConfirmDialog
        open={confirmClose}
        title={t("entry.unsavedTitle")}
        confirmLabel={t("entry.discard")}
        cancelLabel={t("entry.keepEditing")}
        danger
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          onClose();
        }}
      >
        <p>{t("entry.unsavedBody")}</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmDelete}
        title={t("entry.deleteTitle")}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        danger
        busy={saving}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void remove()}
      >
        {line && line.createdById !== me.id && (
          <Notice icon="alert" kind="warn">
            <b>{t("entry.deleteOthers", { name: line.createdByName ?? "—" })}</b>
          </Notice>
        )}
        <p>
          <span className="mono">{line?.sku}</span> {line?.name} · {line?.location ?? "—"} ·{" "}
          {line?.quantity === null ? t("entry.notCounted") : line?.quantity}
        </p>
        <p className="muted">{t("entry.deleteBody")}</p>
      </ConfirmDialog>
    </>
  );
}

function prefillToForm(prefill: Partial<LineInput> | undefined): Partial<FormState> {
  if (!prefill) return {};
  return {
    ...(prefill.sku !== undefined ? { sku: prefill.sku } : {}),
    ...(prefill.name !== undefined ? { name: prefill.name } : {}),
    ...(prefill.location !== undefined ? { location: prefill.location ?? "" } : {}),
    ...(prefill.category !== undefined ? { category: prefill.category ?? "" } : {}),
  };
}
