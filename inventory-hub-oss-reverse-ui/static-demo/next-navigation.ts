/**
 * Stand-in for `next/navigation` in the static demo build (static-demo/vite.config.ts aliases it).
 * The shared screens only read the current path and query; here the browser URL itself is the router.
 * Never imported by the Next.js app.
 */
import { useMemo, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

/** Tells every component that reads the URL that it changed (called by the next/link stand-in after pushState). */
export function notifyNavigation(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

export function usePathname(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.pathname,
    () => "/",
  );
}

export function useSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => "",
  );
  return useMemo(() => new URLSearchParams(search), [search]);
}
