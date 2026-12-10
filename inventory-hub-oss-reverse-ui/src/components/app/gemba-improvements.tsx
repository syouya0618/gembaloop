"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import type { MasterEntry } from "@/domain/api.ts";

const endpoint = "/api/v1/admin/gemba-improvements";
type Issue = { id: string; title: string; status: "open" | "in_progress" | "review" | "done"; dueDate: string | null };
type Result =
  | { status: "available"; improvements: Issue[]; truncated: boolean }
  | { status: "disabled" | "revoked" | "unavailable" };
type View = Result | { status: "idle" | "loading" };

export function GembaImprovements({ entries }: { entries: MasterEntry[] }) {
  const { locale, me, port } = useApp();
  const [enabled, setEnabled] = useState(false);
  const [location, setLocation] = useState("");
  const eligible = port.mode === "live" && me.role === "admin";
  useEffect(() => {
    if (!eligible) return;
    const ctl = new AbortController();
    void fetch(endpoint, { cache: "no-store", credentials: "same-origin", signal: ctl.signal })
      .then(async (r) => r.ok && (await r.json()).enabled === true)
      .then((value) => { if (!ctl.signal.aborted) setEnabled(value); })
      .catch(() => { if (!ctl.signal.aborted) setEnabled(false); });
    return () => ctl.abort();
  }, [eligible]);
  const active = entries.filter((entry) => entry.isActive);
  const selected = active.find((e) => e.id === location);
  if (!eligible || !enabled || !active.length) return null;
  const ja = locale === "ja";
  return (
    <section aria-labelledby="shared-gemba-heading" style={{ marginTop: 18 }}>
      <h2 id="shared-gemba-heading">{ja ? "GembaLoop の共有改善（読み取り専用）" : "Shared GembaLoop improvements (read-only)"}</h2>
      <label>
        {ja ? "共有改善を見る保管場所" : "Location to read shared improvements for"}{" "}
        <select className="field" value={selected?.id ?? ""} onChange={(e) => setLocation(e.target.value)}>
          <option value="">{ja ? "保管場所を選択" : "Choose a location"}</option>
          {active.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </label>
      {selected && <ReadLocation key={selected.id} location={selected.id} ja={ja} onDisabled={() => setEnabled(false)} />}
    </section>
  );
}

function ReadLocation({ location, ja, onDisabled }: { location: string; ja: boolean; onDisabled: () => void }) {
  const [view, setView] = useState<View>({ status: "idle" });
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (view.status !== "available") return;
    // A one-time view, not stored data. Hide it after a short period without polling.
    const timer = setTimeout(() => setView({ status: "idle" }), 30_000);
    return () => clearTimeout(timer);
  }, [view]);
  const labels = {
    open: ja ? "未着手" : "Open",
    in_progress: ja ? "対応中" : "In progress",
    review: ja ? "確認待ち" : "In review",
    done: ja ? "完了" : "Done",
  };
  const read = async () => {
    pending.current?.abort();
    const ctl = new AbortController();
    pending.current = ctl;
    setView({ status: "loading" });
    try {
      const res = await fetch(endpoint + "/" + encodeURIComponent(location), { cache: "no-store", credentials: "same-origin", signal: ctl.signal });
      if (!res.ok) throw new Error("Unavailable");
      const value = (await res.json()) as Result;
      if (ctl.signal.aborted) return;
      if (value.status === "disabled") onDisabled();
      else setView(value);
    } catch {
      if (!ctl.signal.aborted) setView({ status: "unavailable" });
    }
  };
  return (
    <div>
      <button type="button" className="ghost" onClick={() => void read()} disabled={view.status === "loading"}>
        {ja ? "共有改善を読み込む" : "Load shared improvements"}
      </button>
      <div role="status" aria-live="polite">
        {view.status === "loading" && <p>{ja ? "取得中…" : "Loading…"}</p>}
        {view.status === "revoked" && <p>{ja ? "連携の読み取り権限が無効です。棚卸しは続けられます。" : "Read access was revoked. Inventory work can continue."}</p>}
        {view.status === "unavailable" && <p>{ja ? "GembaLoop から取得できません。棚卸しは続けられます。" : "GembaLoop could not be reached or verified. Inventory work can continue."}</p>}
        {view.status === "available" && view.improvements.length === 0 && <p>{ja ? "この保管場所の共有改善はありません。" : "No shared improvements for this location."}</p>}
        {view.status === "available" && view.improvements.length > 0 && (
          <ul>
            {view.improvements.map((issue) => (
              <li key={issue.id}>
                <strong>{issue.title}</strong> · {labels[issue.status]} · {ja ? "期限: " : "Due: "}{issue.dueDate ?? (ja ? "なし" : "None")}
              </li>
            ))}
          </ul>
        )}
        {view.status === "available" && view.truncated && <p>{ja ? "先頭25件を表示しています。" : "Showing the first 25 results."}</p>}
      </div>
    </div>
  );
}
