/**
 * Serves the static demo (.build/pages, made by `pnpm build:pages`) the way GitHub Pages serves a repository site, so
 * the Playwright tests in tests/pages see the same paths as visitors:
 *   - only under PAGES_BASE ("/inventory-hub-oss/" by default); everything else is 404
 *   - a folder without a trailing slash answers 301 to the slash; a folder serves its index.html
 *   - a missing file answers 404 with 404.html
 *   pnpm serve:pages            (PAGES_PORT, default 3220; binds 127.0.0.1 only)
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { pagesBase } from "../static-demo/pages-base.ts";

const root = resolve(".build", "pages");
const base = pagesBase();
const port = Number(process.env.PAGES_PORT ?? 3220);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

if (!existsSync(join(root, "demo", "index.html"))) {
  console.error("[serve-pages] .build/pages/demo/index.html not found: run `pnpm build:pages` first");
  process.exit(1);
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

const server = createServer((req, res) => {
  const send = (status: number, file: string | null, headers: Record<string, string> = {}) => {
    const type = file ? (TYPES[extname(file)] ?? "application/octet-stream") : "text/plain; charset=utf-8";
    res.writeHead(status, { "Content-Type": type, "X-Content-Type-Options": "nosniff", ...headers });
    if (req.method === "HEAD" || !file) res.end(file ? undefined : `${status}\n`);
    else createReadStream(file).pipe(res);
  };
  const notFound = () => send(404, isFile(join(root, "404.html")) ? join(root, "404.html") : null);

  if (req.method !== "GET" && req.method !== "HEAD") return send(405, null, { Allow: "GET, HEAD" });
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (!url.pathname.startsWith(base)) return notFound();

  let relative: string;
  try {
    relative = decodeURIComponent(url.pathname.slice(base.length));
  } catch {
    return send(400, null);
  }
  const target = normalize(join(root, relative));
  if (target !== root && !target.startsWith(root + sep)) return notFound(); // no way out of the site folder

  if (isDirectory(target)) {
    if (!url.pathname.endsWith("/")) return send(301, null, { Location: `${url.pathname}/${url.search}` });
    const index = join(target, "index.html");
    return isFile(index) ? send(200, index) : notFound();
  }
  return isFile(target) ? send(200, target) : notFound();
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[serve-pages] http://127.0.0.1:${port}${base}demo/  (from .build/pages)`);
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
