"use client";

import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import { SERVER_ONLY_FEATURES } from "@/client/demo/capabilities.ts";
import { resetDemo } from "@/client/demo/demo-port.ts";
import { type DemoStep, demoSteps } from "@/client/demo/guide.ts";
import { canAddLine } from "@/domain/permissions.ts";
import type { CountSession, SessionStats } from "@/domain/types.ts";
import { Icon } from "../icons.tsx";
import { ConfirmDialog, Pill, useToast } from "../ui.tsx";
import { statusPill } from "./lines-table.tsx";

/**
 * Demo only: walks visitors through the main path (scan and count → review duplicates → close, finalise and export)
 * with links into the normal screens, a way to start over, and the list of features that need a server.
 * Step states come from the dashboard statistics (src/client/demo/guide.ts); nothing here changes data except the reset.
 */
export function DemoGuide({ stats, session }: { stats: SessionStats; session: CountSession }) {
  const app = useApp();
  const { t, base, me, locale } = app;
  const toast = useToast();
  const [confirmReset, setConfirmReset] = useState(false);
  const steps = demoSteps(stats, session.status);
  const allDone = steps.every((s) => s.done);

  const remaining = (step: DemoStep) => {
    if (step.key === "count") return t("demoGuide.countRemaining", { n: step.remaining ?? 0 });
    if (step.key === "duplicates") return t("demoGuide.duplicatesRemaining", { n: step.remaining ?? 0 });
    return null;
  };
  const actions = (step: DemoStep) => {
    if (step.key === "count")
      return (
        <>
          {canAddLine(me.role, session.status) && (
            <button type="button" className="small" onClick={app.openScanner}>
              <Icon name="scan" />
              {t("dashboard.scan")}
            </button>
          )}
          <Link className="btnlike small" href={`${base}/count?state=pending`}>
            <Icon name="arrow" />
            {t("demoGuide.countAction")}
          </Link>
        </>
      );
    if (step.key === "duplicates")
      return (
        <Link className="btnlike small" href={`${base}/duplicates`}>
          <Icon name="arrow" />
          {t("demoGuide.duplicatesAction")}
        </Link>
      );
    return (
      <Link className="btnlike small" href={`${base}/sessions`}>
        <Icon name="arrow" />
        {t("demoGuide.finishAction")}
      </Link>
    );
  };

  return (
    <section className="panel demoguide" aria-labelledby="demo-guide-title" data-testid="demo-guide">
      <div className="panelhead">
        <div>
          <div className="caps accent">{t("demoGuide.caps")}</div>
          <h2 id="demo-guide-title">{t("demoGuide.title")}</h2>
          <p>{t("demoGuide.sub")}</p>
        </div>
        <button type="button" className="small" onClick={() => setConfirmReset(true)} data-testid="demo-reset">
          <Icon name="refresh" />
          {t("demoGuide.reset")}
        </button>
      </div>
      <ol className="demosteps">
        {steps.map((step, i) => (
          <li
            key={step.key}
            className={`demostep${step.done ? " done" : ""}${step.current ? " current" : ""}`}
            aria-current={step.current ? "step" : undefined}
            data-testid={`demo-step-${step.key}`}
            data-done={step.done ? "true" : "false"}
          >
            <div className="demostep-head">
              <span className="demostep-num" aria-hidden="true">
                {step.done ? <Icon name="check" /> : i + 1}
              </span>
              <div>
                <span className="caps">{t("demoGuide.step", { n: i + 1 })}</span>
                <h3>{t(`demoGuide.${step.key}Title`)}</h3>
              </div>
              {step.done ? (
                <Pill kind="ok">{t("demoGuide.done")}</Pill>
              ) : step.current ? (
                <Pill kind="warn">{t("demoGuide.next")}</Pill>
              ) : null}
            </div>
            <p>{t(`demoGuide.${step.key}Body`)}</p>
            <div className="demostep-foot">
              <span className="tiny muted">{remaining(step) ?? statusPill(t, session.status)}</span>
              <div className="actions">{actions(step)}</div>
            </div>
          </li>
        ))}
      </ol>
      {allDone && (
        <p className="demoguide-done" role="status">
          <Icon name="check" />
          {t("demoGuide.allDone")}
        </p>
      )}
      <details className="demoguide-more">
        <summary>{t("demoGuide.serverOnlyTitle")}</summary>
        <p>{t("demoGuide.serverOnlyText")}</p>
        <ul data-testid="demo-server-only">
          {SERVER_ONLY_FEATURES.map((f) => (
            <li key={f.key}>{t(`demoGuide.only_${f.key}`)}</li>
          ))}
        </ul>
      </details>
      <ConfirmDialog
        open={confirmReset}
        title={t("settings.demoResetTitle")}
        confirmLabel={t("demoGuide.reset")}
        cancelLabel={t("common.cancel")}
        danger
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          resetDemo(locale);
          setConfirmReset(false);
          toast(t("settings.demoResetDone"));
          window.location.href = base;
        }}
      >
        <p>{t("settings.demoResetBody")}</p>
      </ConfirmDialog>
    </section>
  );
}
