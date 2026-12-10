import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = 'gl_session';

/**
 * Per-request Content-Security-Policy with a nonce, plus baseline security headers.
 * Also sends visitors without a session cookie from /app to /login (real validation happens in the API).
 * API routes are excluded by the matcher: they set their own headers and must never be redirected.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith('/app') && !request.cookies.get(SESSION_COOKIE)?.value) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const dev = process.env.NODE_ENV !== 'production';
  const csp = [
    `default-src 'self'`,
    // 'wasm-unsafe-eval' is needed only for the in-browser demo database (PGlite / WebAssembly).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' blob: data:`,
    `font-src 'self'`,
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    `worker-src 'self' blob:`,
    `manifest-src 'self'`,
    `media-src 'self' blob:`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', csp);
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('Referrer-Policy', 'same-origin');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
  res.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  // Self-hosted tool: keep it out of search indexes by default.
  res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  if (request.nextUrl.protocol === 'https:') res.headers.set('Strict-Transport-Security', 'max-age=31536000');
  return res;
}

export const config = {
  matcher: [{ source: '/((?!api/|_next/static|_next/image|pglite/|icons/|sw.js|manifest.webmanifest|favicon.ico|robots.txt).*)' }],
};
