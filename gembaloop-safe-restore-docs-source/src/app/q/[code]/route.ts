import { NextResponse, type NextRequest } from 'next/server';

/**
 * GET /q/{code} — target of a printed QR label. The code is a public identifier (no secret):
 * we only redirect into the app, where login and zone permission are enforced as usual.
 */
export function GET(req: NextRequest, ctx: { params: Promise<{ code: string }> }): Promise<Response> {
  return ctx.params.then(({ code }) => {
    const url = req.nextUrl.clone();
    url.search = '';
    url.pathname = /^[A-Za-z0-9]{6,16}$/.test(code) ? `/app/zones/qr/${code.toUpperCase()}` : '/app';
    return NextResponse.redirect(url, 302);
  });
}
