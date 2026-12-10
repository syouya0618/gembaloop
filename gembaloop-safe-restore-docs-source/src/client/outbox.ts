'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { AppError, isAppError } from '@/core/errors';
import type { OpInput, OpName, Port } from './port';

/**
 * Outbox for work recorded while the server is unreachable.
 * Only operations that are idempotent on the server (client request id / optimistic version) may be queued.
 * This is NOT full offline sync: reads still need the server. The UI always distinguishes
 * "saved on the server" from "waiting on this device".
 *
 * Every item remembers WHO recorded it. On a shared tablet an item is only ever shown to and resent by that
 * same user: if someone else signs in first, the item waits (it is never submitted under the wrong name).
 */
export const QUEUEABLE = ['inspections.saveDraft', 'occurrences.complete', 'improvements.create'] as const;
export type QueueableOp = (typeof QUEUEABLE)[number];

export interface OutboxItem {
  id: string;
  /** The signed-in user who recorded this. */
  userId: string;
  name: QueueableOp;
  input: unknown;
  label: string;
  queuedAt: string;
  /** null = waiting; otherwise the last failure. `conflict` needs a decision from the user. */
  problem: null | { kind: 'conflict' | 'rejected'; message: string };
}

const KEY = 'gl.outbox';
const listeners = new Set<() => void>();
let snapshot: OutboxItem[] | null = null;

function read(): OutboxItem[] {
  if (snapshot) return snapshot;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as OutboxItem[];
    // Items without an owner (written by an older build or by hand) are never sent on anyone's behalf.
    snapshot = Array.isArray(raw) ? raw.filter((i) => typeof i?.userId === 'string' && i.userId !== '') : [];
  } catch {
    snapshot = [];
  }
  return snapshot;
}

function write(items: OutboxItem[]): void {
  snapshot = items;
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    // Storage full or blocked: keep the in-memory copy for this session.
  }
  for (const l of listeners) l();
}

const EMPTY: OutboxItem[] = [];
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** The current user's waiting items, plus how many items of other users are parked on this device. */
export function useOutbox(userId: string): { mine: OutboxItem[]; others: number } {
  const all = useSyncExternalStore(subscribe, read, () => EMPTY);
  return useMemo(() => ({ mine: all.filter((i) => i.userId === userId), others: all.filter((i) => i.userId !== userId).length }), [all, userId]);
}

export const discard = (id: string): void => write(read().filter((i) => i.id !== id));

/**
 * Called on logout: removes this user's unsent records and every local checklist draft from the device.
 * Items parked by other users stay until those users return (they are invisible to anyone else in the UI).
 */
export function clearLocalWork(userId: string): void {
  write(read().filter((i) => i.userId !== userId));
  for (const key of Object.keys(localStorage)) if (key.startsWith('gl.draft.')) localStorage.removeItem(key);
}

/**
 * Tries the call; if the server cannot be reached the request is queued and `{ queued: true }` is returned.
 * Any real answer from the server (including validation errors and conflicts) is returned / thrown as usual.
 */
export async function callOrQueue<N extends QueueableOp & OpName>(port: Port, userId: string, name: N, input: OpInput<N>, label: string): Promise<{ queued: true } | { queued: false; data: Awaited<ReturnType<Port['call']>> }> {
  try {
    return { queued: false, data: await port.call(name, input) };
  } catch (e) {
    if (!isAppError(e) || e.code !== 'OFFLINE' || port.kind !== 'http') throw e;
    // A later save of the same checklist by the same person replaces the earlier queued one.
    const sameDraft = (i: OutboxItem) => name === 'inspections.saveDraft' && i.name === name && i.userId === userId && (i.input as { id?: string }).id === (input as { id?: string }).id;
    write([...read().filter((i) => !sameDraft(i)), { id: crypto.randomUUID(), userId, name, input, label, queuedAt: new Date().toISOString(), problem: null }]);
    return { queued: true };
  }
}

let flushing = false;

/**
 * Resends what the CURRENT user recorded. Stops at the first connectivity failure; server rejections are kept
 * for the user to resolve. Items of other users are never touched.
 */
export async function flush(port: Port, userId: string): Promise<{ sent: number; remaining: number }> {
  const mine = () => read().filter((i) => i.userId === userId);
  if (flushing || port.kind !== 'http') return { sent: 0, remaining: mine().length };
  flushing = true;
  let sent = 0;
  try {
    for (const item of mine()) {
      if (item.problem) continue;
      try {
        await port.call(item.name, item.input as never);
        sent++;
        discard(item.id);
      } catch (e) {
        const err = isAppError(e) ? e : new AppError('INTERNAL', 'Unexpected error');
        if (err.code === 'OFFLINE' || err.code === 'UNAUTHORIZED') break;
        write(read().map((i) => (i.id === item.id ? { ...i, problem: { kind: err.code === 'CONFLICT' ? ('conflict' as const) : ('rejected' as const), message: err.message } } : i)));
      }
    }
  } finally {
    flushing = false;
  }
  return { sent, remaining: mine().length };
}

/** Conflict resolution "keep mine": re-reads the current version and resends this device's answers on top of it. */
export async function overwriteDraft(port: Port, item: OutboxItem): Promise<void> {
  if (item.name !== 'inspections.saveDraft') return;
  const input = item.input as OpInput<'inspections.saveDraft'>;
  const cur = await port.call('inspections.get', { id: input.id });
  await port.call('inspections.saveDraft', { ...input, version: cur.inspection.version });
  discard(item.id);
}
