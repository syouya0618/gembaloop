import { NextResponse } from 'next/server';
import { SYSTEM } from '@/core/db';
import { getRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';

/** Liveness / readiness for Docker health checks. Reveals nothing but "ok". */
export async function GET(): Promise<Response> {
  try {
    const rt = await getRuntime();
    await rt.db.tx(SYSTEM, (q) => q.query('select 1').then(() => undefined));
    return NextResponse.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ status: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
