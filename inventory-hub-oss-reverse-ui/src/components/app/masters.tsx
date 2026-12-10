"use client";

import { useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import { useDebounced, useResource } from "@/client/hooks.ts";
import type { ItemInput } from "@/client/port.ts";
import type { Item, MasterEntry } from "@/domain/api.ts";
import type { MasterKind } from "@/domain/validation.ts";
import { Icon } from "../icons.tsx";
import { Dialog, Empty, ErrorBox, errorText, Field, fieldErrors, Loading, Notice, PageHead, Pill, useToast } from "../ui.tsx";
import { GembaImprovements } from "./gemba-improvements.tsx";
import { ImportPanel } from "./import.tsx";

type Tab = "items" | MasterKind | "import";

export function MastersScreen() {
  const { t, me } = useApp();
  const [tab, setTab] = useState<Tab>("items");
  if (me.role !== "admin") {
    return (
      <>
        <PageHead caps={t("masters.caps")} title={t("masters.title")} sub={t("masters.subtitle")} />
        <Notice icon="lock">{t("masters.readOnly")}</Notice>
      </>
    );
  }
  const tabs: [Tab, string][] = [
    ["items", t("masters.tabItems")],
    ["categories", t("masters.tabCategories")],
    ["locations", t("masters.tabLocations")],
    ["units", t("masters.tabUnits")],
    ["import", t("masters.tabImport")],
  ];
  return (
    <>
      <PageHead caps={t("masters.caps")} title={t("masters.title")} sub={t("masters.subtitle")} />
      <div className="panel">
        <div className="tabs" role="tablist" aria-label={t("masters.title")}>
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`tab ${tab === id ? "on" : ""}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "items" && <ItemsPanel />}
        {(tab === "categories" || tab === "locations" || tab === "units") && <MasterPanel key={tab} kind={tab} />}
        {tab === "import" && <ImportPanel />}
      </div>
    </>
  );
}

function MasterPanel({ kind }: { kind: MasterKind }) {
  const { t, port } = useApp();
  const toast = useToast();
  const list = useResource(() => port.masters(kind, true), [kind, port]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const subtitle = t(`masters.${kind}Sub`);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast(t("masters.saved"));
      list.reload();
    } catch (err) {
      setError(errorText(t, err));
      list.reload();
    } finally {
      setBusy(false);
    }
  };
  const entries = list.data ?? [];
  const move = (index: number, delta: number) => {
    const ids = entries.map((e) => e.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target] as string, ids[index] as string];
    void act(() => port.reorderMaster(kind, ids));
  };

  return (
    <div className="panelbody" style={{ paddingTop: 14 }}>
      <p className="muted tiny">
        {subtitle} · {t("masters.sortHint")}
      </p>
      {error && <ErrorBox text={error} />}
      <form
        className="actions"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          void act(async () => {
            await port.createMaster(kind, name.trim());
            setName("");
          });
        }}
      >
        <input
          className="field"
          style={{ flex: 1, minWidth: 180 }}
          value={name}
          maxLength={kind === "units" ? 20 : 60}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("masters.newName")}
          aria-label={t("masters.newName")}
        />
        <button type="submit" className="primary" disabled={busy || !name.trim()}>
          <Icon name="plus" />
          {t("masters.addEntry")}
        </button>
      </form>
      {list.loading && !list.data ? (
        <Loading label={t("common.loading")} />
      ) : entries.length === 0 ? (
        <Empty title={t("masters.empty")} />
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: "12px 0 0" }}>
          {entries.map((entry, index) => (
            <MasterRow
              key={entry.id}
              entry={entry}
              first={index === 0}
              last={index === entries.length - 1}
              busy={busy}
              onMove={(d) => move(index, d)}
              onSave={(next) => act(() => port.updateMaster(kind, entry.id, { ...next, expectedVersion: entry.version }))}
            />
          ))}
        </ul>
      )}
      {kind === "locations" && <GembaImprovements entries={entries} />}
    </div>
  );
}

function MasterRow({
  entry,
  first,
  last,
  busy,
  onMove,
  onSave,
}: {
  entry: MasterEntry;
  first: boolean;
  last: boolean;
  busy: boolean;
  onMove: (delta: number) => void;
  onSave: (next: { name: string; isActive: boolean }) => void;
}) {
  const { t } = useApp();
  const [name, setName] = useState(entry.name);
  return (
    <li className="sessionrow" style={{ padding: "10px 0" }}>
      <div className="actions" style={{ flex: 1 }}>
        <input
          className="field"
          style={{ maxWidth: 320 }}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t("masters.renameLabel", { name: entry.name })}
          onBlur={() => {
            if (name.trim() && name.trim() !== entry.name) onSave({ name: name.trim(), isActive: entry.isActive });
          }}
        />
        {entry.isActive ? <Pill kind="ok">{t("common.active")}</Pill> : <Pill>{t("common.inactive")}</Pill>}
      </div>
      <div className="actions">
        <button
          type="button"
          className="iconbtn"
          disabled={busy || first}
          onClick={() => onMove(-1)}
          aria-label={`${t("common.moveUp")}: ${entry.name}`}
        >
          <Icon name="up" />
        </button>
        <button
          type="button"
          className="iconbtn"
          disabled={busy || last}
          onClick={() => onMove(1)}
          aria-label={`${t("common.moveDown")}: ${entry.name}`}
        >
          <Icon name="down" />
        </button>
        <button type="button" className="small" disabled={busy} onClick={() => onSave({ name: entry.name, isActive: !entry.isActive })}>
          {entry.isActive ? t("users.disable") : t("users.enable")}
        </button>
      </div>
    </li>
  );
}

function ItemsPanel() {
  const { t, port } = useApp();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const query = useDebounced(q, 250);
  const items = useResource(
    () => port.items({ q: query || undefined, includeInactive: showInactive, page, pageSize: 50 }),
    [query, showInactive, page, port],
  );
  const data = items.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <div className="filters">
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder={t("masters.itemsSearch")}
            aria-label={t("masters.itemsSearch")}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          {t("masters.showInactive")}
        </label>
        <button type="button" className="primary" onClick={() => setEditing("new")}>
          <Icon name="plus" />
          {t("masters.addItem")}
        </button>
      </div>
      {items.error && !data ? (
        <ErrorBox text={errorText(t, items.error)} onRetry={items.reload} retryLabel={t("common.retry")} />
      ) : !data ? (
        <Loading label={t("common.loading")} />
      ) : data.items.length === 0 ? (
        <Empty title={t("masters.empty")} />
      ) : (
        <div className="tablewrap mobilecards">
          <table>
            <caption className="sr-only">{t("masters.tabItems")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("count.colItem")}</th>
                <th scope="col">{t("masters.itemUnit")}</th>
                <th scope="col">{t("masters.itemCategory")}</th>
                <th scope="col">{t("masters.itemLocation")}</th>
                <th scope="col">{t("count.colState")}</th>
                <th scope="col">
                  <span className="sr-only">{t("common.edit")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <span className="itemname">{item.name}</span>
                    <span className="sku">
                      {item.sku}
                      {item.barcode ? ` · ${item.barcode}` : ""}
                    </span>
                  </td>
                  <td data-label={t("masters.itemUnit")}>{item.unit}</td>
                  <td data-label={t("masters.itemCategory")}>{item.categoryName ?? "—"}</td>
                  <td data-label={t("masters.itemLocation")} className="mono">
                    {item.locationName ?? "—"}
                  </td>
                  <td data-label={t("count.colState")}>
                    {item.isActive ? <Pill kind="ok">{t("common.active")}</Pill> : <Pill>{t("common.inactive")}</Pill>}
                  </td>
                  <td className="rowactions">
                    <button
                      type="button"
                      className="linkbtn"
                      onClick={() => setEditing(item)}
                      aria-label={`${t("common.edit")}: ${item.sku}`}
                    >
                      <Icon name="edit" />
                      {t("common.edit")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="sub">
        <span>{data ? t("count.resultCount", { shown: data.items.length, total: data.total }) : ""}</span>
        {pages > 1 && (
          <div className="pager">
            <button type="button" className="small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              {t("common.prev")}
            </button>
            <span className="mono">{t("common.pageOf", { page, pages })}</span>
            <button type="button" className="small" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
              {t("common.next")}
            </button>
          </div>
        )}
      </div>
      {editing && (
        <ItemDialog
          item={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            items.reload();
          }}
        />
      )}
    </>
  );
}

function ItemDialog({ item, onClose, onSaved }: { item: Item | null; onClose: () => void; onSaved: () => void }) {
  const { t, port } = useApp();
  const toast = useToast();
  const masters = useResource(
    () => Promise.all([port.masters("categories", true), port.masters("locations", true), port.masters("units", true)]),
    [port],
  );
  const [form, setForm] = useState<ItemInput>({
    sku: item?.sku ?? "",
    name: item?.name ?? "",
    unit: item?.unit ?? "",
    categoryId: item?.categoryId ?? null,
    locationId: item?.locationId ?? null,
    barcode: item?.barcode ?? null,
    note: item?.note ?? null,
    isActive: item?.isActive ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [categories, locations, units] = masters.data ?? [[], [], []];
  const unitNames = units.map((u) => u.name);
  const set = <K extends keyof ItemInput>(k: K, v: ItemInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const input = { ...form, unit: form.unit || unitNames[0] || "" };
      if (item) await port.updateItem(item.id, { ...input, expectedVersion: item.version });
      else await port.createItem(input);
      toast(t("masters.saved"));
      onSaved();
    } catch (err) {
      setErrors(fieldErrors(t, err));
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      title={item ? t("masters.editItem") : t("masters.addItem")}
      onClose={onClose}
      closeLabel={t("common.close")}
      footer={
        <>
          <button type="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="primary" onClick={() => void save()} disabled={busy || !form.sku.trim() || !form.name.trim()}>
            <Icon name="check" />
            {t("common.save")}
          </button>
        </>
      }
    >
      {error && <ErrorBox text={error} />}
      <div className="formgrid">
        <Field label={t("masters.itemSku")} required requiredLabel={t("common.required")} error={errors.sku}>
          <input className="field mono" value={form.sku} onChange={(e) => set("sku", e.target.value)} maxLength={64} />
        </Field>
        <Field label={t("masters.itemName")} required requiredLabel={t("common.required")} error={errors.name}>
          <input className="field" value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={120} />
        </Field>
        <Field label={t("masters.itemUnit")} required requiredLabel={t("common.required")} error={errors.unit}>
          <select value={form.unit || unitNames[0] || ""} onChange={(e) => set("unit", e.target.value)}>
            {(form.unit && !unitNames.includes(form.unit) ? [form.unit, ...unitNames] : unitNames).map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("masters.itemBarcode")} error={errors.barcode}>
          <input
            className="field mono"
            value={form.barcode ?? ""}
            onChange={(e) => set("barcode", e.target.value || null)}
            maxLength={64}
            inputMode="numeric"
          />
        </Field>
        <Field label={t("masters.itemCategory")}>
          <select value={form.categoryId ?? ""} onChange={(e) => set("categoryId", e.target.value || null)}>
            <option value="">{t("common.none")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.isActive ? "" : ` (${t("common.inactive")})`}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("masters.itemLocation")}>
          <select value={form.locationId ?? ""} onChange={(e) => set("locationId", e.target.value || null)}>
            <option value="">{t("common.none")}</option>
            {locations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.isActive ? "" : ` (${t("common.inactive")})`}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("masters.itemNote")} full>
          <textarea
            className="field"
            rows={2}
            value={form.note ?? ""}
            onChange={(e) => set("note", e.target.value || null)}
            maxLength={500}
          />
        </Field>
        <div className="full">
          <label className="check">
            <input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive", e.target.checked)} />
            {t("masters.itemActive")}
          </label>
          <span className="fieldhint">{t("masters.deactivateHint")}</span>
        </div>
      </div>
    </Dialog>
  );
}
