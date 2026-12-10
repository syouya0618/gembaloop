"use client";

import { useApp } from "@/client/app-context.tsx";
import { Icon } from "../icons.tsx";
import { PageHead } from "../ui.tsx";

export function HelpScreen() {
  const { t } = useApp();
  const terms = ["Session", "Line", "Pending", "Planned", "Final"] as const;
  return (
    <>
      <PageHead caps={t("help.caps")} title={t("help.title")} sub={t("help.subtitle")} />
      <div className="cards3">
        <section className="panel feature" aria-labelledby="help-quick">
          <div className="bigicon">
            <Icon name="book" />
          </div>
          <h3 id="help-quick">{t("help.quickTitle")}</h3>
          <ol className="steps">
            {[1, 2, 3, 4, 5].map((n) => (
              <li key={n}>{t(`help.quick${n}`)}</li>
            ))}
          </ol>
        </section>
        <section className="panel feature" aria-labelledby="help-terms">
          <div className="bigicon">
            <Icon name="clip" />
          </div>
          <h3 id="help-terms">{t("help.glossaryTitle")}</h3>
          <dl className="kv">
            {terms.map((term) => (
              <div key={term} style={{ display: "contents" }}>
                <dt>{t(`help.term${term}`)}</dt>
                <dd>{t(`help.term${term}Text`)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="panel feature" aria-labelledby="help-roles">
          <div className="bigicon">
            <Icon name="shield" />
          </div>
          <h3 id="help-roles">{t("help.rolesTitle")}</h3>
          <dl className="kv">
            {(["admin", "worker", "viewer"] as const).map((r) => (
              <div key={r} style={{ display: "contents" }}>
                <dt>{t(`roles.${r}`)}</dt>
                <dd>{t(`roles.${r}Help`)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="panel feature" aria-labelledby="help-docs">
          <div className="bigicon">
            <Icon name="code" />
          </div>
          <h3 id="help-docs">{t("help.docsTitle")}</h3>
          <p>{t("help.docsText")}</p>
          <ul className="steps mono tiny">
            {["docQuick", "docUser", "docDeploy", "docCustom", "docAi", "docTrouble"].map((k) => (
              <li key={k}>{t(`help.${k}`)}</li>
            ))}
          </ul>
        </section>
        <section className="panel feature" aria-labelledby="help-trouble">
          <div className="bigicon">
            <Icon name="alert" />
          </div>
          <h3 id="help-trouble">{t("help.troubleTitle")}</h3>
          <ul className="steps">
            {[1, 2, 3].map((n) => (
              <li key={n}>{t(`help.trouble${n}`)}</li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
