import Link from "next/link";
import { Icon, Logo } from "@/components/icons.tsx";
import { createT } from "@/i18n/index.ts";
import { getAppMode } from "@/server/config.ts";
import { getPreferences } from "@/server/page-context.ts";

export const dynamic = "force-dynamic";

export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { locale } = await getPreferences();
  const t = createT(locale);
  const { error } = await searchParams;
  const demoOnly = getAppMode() === "demo-only";
  const errorKey = error && /^[a-z_]{1,40}$/.test(error) ? `errors.${error}` : null;
  return (
    <main className="authpage">
      <div className="panel authcard" style={{ width: "min(100%, 720px)" }}>
        <div className="brand">
          <Logo />
          <div>
            <b>{t("common.appName")}</b>
            <small>{t("common.openSource")}</small>
          </div>
        </div>
        <div className="caps accent">{t("welcome.lead")}</div>
        <h1>{t("welcome.title")}</h1>
        <p className="muted">{t("welcome.text")}</p>
        {errorKey && (
          <div className="notice danger" role="alert">
            <Icon name="alert" />
            <div>{t(errorKey)}</div>
          </div>
        )}
        <div className="actions" style={{ margin: "18px 0" }}>
          <a className="btnlike primary" href="/demo">
            <Icon name="arrow" />
            {t("welcome.demoCta")}
          </a>
          {!demoOnly && (
            <Link className="btnlike" href="/login">
              {t("welcome.loginCta")}
            </Link>
          )}
        </div>
        {demoOnly && (
          <div className="notice">
            <Icon name="shield" />
            <div>
              <b>{t("welcome.notConfigured")}</b>
              <br />
              {t("welcome.sharedHow")}:
              <ol className="steps">
                <li>{t("welcome.sharedStep1")}</li>
                <li>{t("welcome.sharedStep2")}</li>
                <li>{t("welcome.sharedStep3")}</li>
              </ol>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
