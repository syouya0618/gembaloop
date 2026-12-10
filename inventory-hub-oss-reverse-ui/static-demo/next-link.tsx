/**
 * Stand-in for `next/link` in the static demo build (static-demo/vite.config.ts aliases it).
 * Same-origin clicks change the URL with the history API and re-render, like Next's client router; modified clicks
 * (new tab, download, …) and other origins keep the browser's default. Never imported by the Next.js app.
 */
import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { notifyNavigation } from "./next-navigation.ts";

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  prefetch?: boolean;
  replace?: boolean;
  scroll?: boolean;
};

export default function Link({ href, prefetch: _prefetch, replace = false, scroll = true, onClick, children, ...rest }: LinkProps) {
  function navigate(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (rest.target && rest.target !== "_self") return;
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) return;
    event.preventDefault();
    if (replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
    if (scroll) window.scrollTo(0, 0);
    notifyNavigation();
  }
  return (
    <a {...rest} href={href} onClick={navigate}>
      {children}
    </a>
  );
}
