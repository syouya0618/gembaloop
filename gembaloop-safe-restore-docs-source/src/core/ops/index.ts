import type { z } from 'zod';
import { uuid } from '../crypto';
import type { Db } from '../db';
import type { Actor } from '../domain/rules';
import { AppError, forbidden, fromDbError, invalid, isAppError, notFound } from '../errors';
import { improvementOps } from './improvements';
import { insightOps } from './insights';
import { inspectionOps } from './inspections';
import { integrationOps } from './integration';
import { audit, loadOrg, makeCtx, type Ctx, type Env, type OpDef } from './kit';
import { orgOps } from './org';
import { placeOps } from './places';
import { recordOps } from './records';
import { scheduleOps } from './schedule';
import { templateOps } from './templates';

/**
 * The single registry of business operations. The HTTP API (`POST /api/v1/ops/{name}`) and the
 * in-browser demo both execute exactly these definitions, so a rule can never differ between them.
 */
export const ops = {
  ...orgOps,
  ...placeOps,
  ...templateOps,
  ...scheduleOps,
  ...inspectionOps,
  ...improvementOps,
  ...recordOps,
  ...insightOps,
  ...integrationOps,
};

export type OpName = keyof typeof ops;
export type OpInput<N extends OpName> = z.input<(typeof ops)[N]['input']>;
export type OpOutput<N extends OpName> = Awaited<ReturnType<(typeof ops)[N]['handler']>>;

export const isOpName = (name: string): name is OpName => Object.prototype.hasOwnProperty.call(ops, name);
export const isMutation = (name: OpName): boolean => ops[name].mutation;

export interface Runtime {
  db: Db;
  env: Env;
}

export interface CallMeta {
  requestId?: string;
  now?: Date;
}

/** Opens one transaction with the actor's RLS context and hands a fully built `Ctx` to `fn`. */
export async function withCtx<T>(rt: Runtime, actor: Actor, fn: (ctx: Ctx) => Promise<T>, meta: CallMeta = {}): Promise<T> {
  try {
    let afterCommit: (() => Promise<void>)[] = [];
    const out = await rt.db.tx({ userId: actor.id, role: actor.role }, async (q) => {
      const org = await loadOrg(q);
      const ctx = makeCtx(q, actor, rt.env, org, meta.requestId ?? uuid(), meta.now);
      afterCommit = ctx.afterCommit;
      return fn(ctx);
    });
    // Committed. A failing clean-up (e.g. an already missing file) must not turn a successful request into an error.
    for (const hook of afterCommit) await hook().catch((e: unknown) => console.warn(JSON.stringify({ level: 'warn', msg: 'after-commit clean-up failed', error: e instanceof Error ? e.message : 'unknown' })));
    return out;
  } catch (e) {
    if (isAppError(e)) throw e;
    const mapped = fromDbError(e);
    if (mapped) throw mapped;
    throw e;
  }
}

export async function runOp<N extends OpName>(rt: Runtime, actor: Actor, name: N, rawInput: unknown, meta: CallMeta = {}): Promise<OpOutput<N>> {
  if (!isOpName(name)) throw notFound('operation');
  const def = ops[name] as unknown as OpDef;
  if (!def.roles.includes(actor.role)) throw forbidden(`Your role (${actor.role}) cannot perform ${name}`);
  const parsed = def.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw invalid('Invalid input', { issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })) });
  }
  const result: unknown = await withCtx(
    rt,
    actor,
    async (ctx) => {
      const out = await def.handler(ctx, parsed.data);
      if (def.mutation) {
        const input = parsed.data as Record<string, unknown> | undefined;
        const result = out as Record<string, unknown> | undefined;
        const targetId = [result?.id, input?.id].find((v): v is string => typeof v === 'string') ?? null;
        await audit(ctx, name, name.split('.')[0] ?? null, targetId);
      }
      return out;
    },
    meta,
  );
  return result as OpOutput<N>;
}

export { AppError };
export type { Ctx, Env, OpDef };
