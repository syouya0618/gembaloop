/**
 * The path GitHub Pages serves this repository under: "/<repository-name>/". CI passes PAGES_BASE from the repository
 * name; the default matches this repository. Shared by the Vite build, the local Pages server and the Playwright config.
 */
export const DEFAULT_PAGES_BASE = "/inventory-hub-oss/";

export function pagesBase(value: string | undefined = process.env.PAGES_BASE): string {
  const base = value?.trim() || DEFAULT_PAGES_BASE;
  const segments = base.split("/").filter(Boolean);
  if (!/^\/([A-Za-z0-9._-]+\/)*$/.test(base) || segments.some((s) => s === "." || s === "..")) {
    throw new Error(`PAGES_BASE must look like "/repository-name/" (got ${JSON.stringify(base)})`);
  }
  return base;
}
