"use client";

import { useState } from "react";
import { saveBlob } from "@/client/api.ts";
import { useApp } from "@/client/app-context.tsx";
import type { ImportPreview } from "@/domain/api.ts";
import { IMPORT_FIELDS, type ImportField, type ImportKind, type ImportMapping, type ImportOptions, TEMPLATES } from "@/domain/import.ts";
import { Icon } from "../icons.tsx";
import { ErrorBox, errorText, Field, Notice, Pill, useToast } from "../ui.tsx";

const MAX_BYTES = 2 * 1024 * 1024;

/** Decodes a CSV file: UTF-8 (with or without BOM) first, then Shift_JIS (common for Japanese Excel). */
export async function decodeCsvFile(file: File): Promise<{ text: string; encoding: string }> {
  const buffer = await file.arrayBuffer();
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buffer), encoding: "UTF-8" };
  } catch {
    return { text: new TextDecoder("shift_jis").decode(buffer), encoding: "Shift_JIS" };
  }
}

export function ImportPanel() {
  const app = useApp();
  const { t, port, current, locale } = app;
  const toast = useToast();
  const [kind, setKind] = useState<ImportKind>("items");
  const [file, setFile] = useState<{ name: string; text: string; encoding: string } | null>(null);
  const [mapping, setMapping] = useState<ImportMapping | undefined>(undefined);
  const [options, setOptions] = useState<ImportOptions>({ duplicateMode: "skip", errorMode: "all_or_nothing", createMissingMasters: true });
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionId = kind === "lines" ? (current?.status === "active" ? current.id : null) : null;
  const fieldLabel = (f: ImportField) =>
    ({
      sku: t("entry.sku"),
      name: t("entry.name"),
      unit: t("entry.unit"),
      category: t("entry.category"),
      location: t("entry.location"),
      barcode: t("masters.itemBarcode"),
      quantity: t("entry.quantity"),
      note: t("entry.note"),
    })[f];

  const body = () => ({ kind, sessionId, fileName: file?.name ?? null, csv: file?.text ?? "", mapping, options });

  const runPreview = async (nextMapping?: ImportMapping) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const result = await port.importPreview({ ...body(), mapping: nextMapping ?? mapping });
      setPreview(result);
      setMapping(result.mapping);
    } catch (err) {
      setPreview(null);
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const result = await port.importCommit({ ...body(), fingerprint: preview.fingerprint });
      toast(t("importer.done", { inserted: result.inserted, updated: result.updated, skipped: result.skipped }));
      setPreview(null);
      setFile(null);
      setMapping(undefined);
      app.bump();
    } catch (err) {
      setError(errorText(t, err));
      if (err && typeof err === "object" && "code" in err && (err as { code: string }).code === "preview_stale") void runPreview();
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setPreview(null);
    setMapping(undefined);
  };

  return (
    <div className="panelbody" style={{ paddingTop: 14 }}>
      <p className="muted">{t("importer.intro")}</p>
      {error && <ErrorBox text={error} />}
      <div className="formgrid">
        <Field label={t("importer.kind")}>
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ImportKind);
              setOptions((o) => ({ ...o, duplicateMode: "skip" }));
              reset();
            }}
          >
            <option value="items">{t("importer.kindItems")}</option>
            <option value="lines">{t("importer.kindLines")}</option>
          </select>
        </Field>
        <div className="label">
          <span>{t("importer.template")}</span>
          <button
            type="button"
            onClick={() =>
              saveBlob(
                new Blob([`\uFEFF${TEMPLATES[kind][locale]}`], { type: "text/csv;charset=utf-8" }),
                `inventory-hub-${kind}-template.csv`,
              )
            }
          >
            <Icon name="download" />
            {t("importer.template")}
          </button>
        </div>
        {kind === "lines" && !sessionId && (
          <div className="full">
            <Notice icon="clip" kind="warn">
              {t("importer.noSession")}
            </Notice>
          </div>
        )}
        {kind === "lines" && sessionId && current && (
          <div className="full">
            <Notice icon="clip">
              <b>{current.name}</b>
            </Notice>
          </div>
        )}
        <Field label={t("importer.file")} full hint={file ? t("importer.encoding", { enc: file.encoding }) : undefined}>
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            className="field"
            data-testid="import-file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              reset();
              if (!f) return;
              if (f.size > MAX_BYTES) {
                setError(t("importer.tooLarge"));
                return;
              }
              try {
                const decoded = await decodeCsvFile(f);
                setFile({ name: f.name, ...decoded });
                setError(null);
              } catch {
                setError(t("importer.readFailed"));
              }
            }}
          />
        </Field>
        <fieldset className="full" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label" style={{ marginBottom: 6 }}>
            <span>{t("importer.options")}</span>
          </legend>
          <label className="check">
            <input
              type="radio"
              name="dup"
              checked={options.duplicateMode === "skip"}
              onChange={() => {
                setOptions((o) => ({ ...o, duplicateMode: "skip" }));
                reset();
              }}
            />
            {kind === "items" ? t("importer.dupSkip") : t("importer.dupLinesSkip")}
          </label>
          <label className="check">
            <input
              type="radio"
              name="dup"
              checked={options.duplicateMode !== "skip"}
              onChange={() => {
                setOptions((o) => ({ ...o, duplicateMode: kind === "items" ? "update" : "add" }));
                reset();
              }}
            />
            {kind === "items" ? t("importer.dupUpdate") : t("importer.dupLinesAdd")}
          </label>
          <label className="check">
            <input
              type="radio"
              name="err"
              checked={options.errorMode === "all_or_nothing"}
              onChange={() => {
                setOptions((o) => ({ ...o, errorMode: "all_or_nothing" }));
                reset();
              }}
            />
            {t("importer.errAll")}
          </label>
          <label className="check">
            <input
              type="radio"
              name="err"
              checked={options.errorMode === "valid_only"}
              onChange={() => {
                setOptions((o) => ({ ...o, errorMode: "valid_only" }));
                reset();
              }}
            />
            {t("importer.errValid")}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={options.createMissingMasters}
              onChange={(e) => {
                setOptions((o) => ({ ...o, createMissingMasters: e.target.checked }));
                reset();
              }}
            />
            {t("importer.createMasters")}
          </label>
        </fieldset>
      </div>
      <div className="actions" style={{ marginTop: 14 }}>
        <button type="button" onClick={() => void runPreview()} disabled={!file || busy || (kind === "lines" && !sessionId)}>
          <Icon name="search" />
          {t("importer.preview")}
        </button>
      </div>

      {preview && (
        <div style={{ marginTop: 18 }} data-testid="import-preview">
          <h3>{t("importer.mapping")}</h3>
          <div className="formgrid">
            {IMPORT_FIELDS[kind].map(({ key, required }) => (
              <Field key={key} label={fieldLabel(key)} required={required} requiredLabel={t("common.required")}>
                <select
                  value={preview.mapping[key] ?? ""}
                  onChange={(e) => {
                    const next = { ...preview.mapping, [key]: e.target.value === "" ? null : Number(e.target.value) };
                    void runPreview(next);
                  }}
                >
                  <option value="">{t("importer.notMapped")}</option>
                  {preview.header.map((h, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: CSV headers may repeat; the column index is the identity
                    <option key={`${h}-${i}`} value={i}>
                      {h || `#${i + 1}`}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
          <Notice icon={preview.plan.counts.error > 0 ? "alert" : "check"} kind={preview.plan.counts.error > 0 ? "warn" : ""}>
            <b data-testid="import-summary">{t("importer.summary", preview.plan.counts)}</b>
            {[...preview.plan.newMasters.categories, ...preview.plan.newMasters.locations, ...preview.plan.newMasters.units].length > 0 && (
              <div>
                {t("importer.newMasters", {
                  list: [
                    ...preview.plan.newMasters.categories,
                    ...preview.plan.newMasters.locations,
                    ...preview.plan.newMasters.units,
                  ].join(", "),
                })}
              </div>
            )}
            {preview.plan.rows.length < preview.totalRows && (
              <div>{t("importer.previewLimited", { shown: preview.plan.rows.length, total: preview.totalRows })}</div>
            )}
          </Notice>
          <div className="tablewrap mobilecards">
            <table>
              <caption className="sr-only">{t("importer.preview")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("importer.colLine")}</th>
                  <th scope="col">{t("importer.colAction")}</th>
                  <th scope="col">{t("importer.colValues")}</th>
                  <th scope="col">{t("importer.colDetail")}</th>
                </tr>
              </thead>
              <tbody>
                {preview.plan.rows.map((row) => (
                  <tr key={row.line}>
                    <td className="mono">{row.line}</td>
                    <td data-label={t("importer.colAction")}>
                      <Pill kind={row.action === "error" ? "danger" : row.action === "skip" ? "" : row.action === "update" ? "warn" : "ok"}>
                        {t(`importer.action${row.action[0]?.toUpperCase()}${row.action.slice(1)}`)}
                      </Pill>
                    </td>
                    <td data-label={t("importer.colValues")}>
                      <span className="mono">{row.values.sku || "—"}</span> {row.values.name}
                      <span className="muted tiny">
                        {" "}
                        {[row.values.unit, row.values.category, row.values.location, row.values.quantity ?? undefined]
                          .filter((x) => x !== null && x !== undefined && x !== "")
                          .join(" · ")}
                      </span>
                    </td>
                    <td data-label={t("importer.colDetail")}>
                      {row.errors.map((e, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: a row's error list is static
                        <div key={`${e.field}-${i}`} className="danger-text">
                          {e.field !== "_" ? `${fieldLabel(e.field)}: ` : ""}
                          {t(`fields.${e.code}`)}
                        </div>
                      ))}
                      {row.reason === "exists" && <span className="muted">{t("importer.reasonExists")}</span>}
                      {row.reason === "unchanged" && <span className="muted">{t("importer.reasonUnchanged")}</span>}
                      {row.changes.length > 0 && (
                        <div className="muted tiny">{t("importer.changes", { fields: row.changes.map(fieldLabel).join(", ") })}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!preview.plan.canCommit && (
            <Notice icon="alert" kind="warn">
              {preview.plan.counts.insert + preview.plan.counts.update === 0 ? t("importer.nothingToCommit") : t("importer.cannotCommit")}
            </Notice>
          )}
          <div className="actions" style={{ marginTop: 12 }}>
            <button type="button" className="primary" onClick={() => void commit()} disabled={busy || !preview.plan.canCommit}>
              <Icon name="upload" />
              {t("importer.commit")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
