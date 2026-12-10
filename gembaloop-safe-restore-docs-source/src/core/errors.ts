export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'CONFLICT'
  | 'INVALID_STATE'
  | 'RATE_LIMITED'
  | 'UPSTREAM'
  | 'OFFLINE'
  | 'INTERNAL';

const STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  CONFLICT: 409,
  INVALID_STATE: 422,
  RATE_LIMITED: 429,
  UPSTREAM: 502,
  OFFLINE: 503,
  INTERNAL: 500,
};

/** Error with a stable machine code. `detail` must never contain secrets. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly detail?: Record<string, unknown>;
  constructor(code: ErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.detail = detail;
  }
  get status(): number {
    return STATUS[this.code];
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
export const forbidden = (message = 'Not allowed') => new AppError('FORBIDDEN', message);
export const invalid = (message: string, detail?: Record<string, unknown>) => new AppError('VALIDATION', message, detail);
export const badState = (message: string, detail?: Record<string, unknown>) => new AppError('INVALID_STATE', message, detail);
/** Optimistic concurrency failure: the row changed since the client read it. */
export const conflict = (what: string, currentVersion?: number) =>
  new AppError('CONFLICT', `${what} was changed by someone else`, { currentVersion });

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError || (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AppError');
}

/** Maps Postgres SQLSTATE codes raised by constraints / RLS to AppErrors. */
export function fromDbError(e: unknown): AppError | null {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  if (typeof code !== 'string') return null;
  if (code === '42501') return new AppError('FORBIDDEN', 'Not allowed by data policy');
  if (code === '23505') return new AppError('CONFLICT', 'Duplicate record');
  if (code === '23503') return new AppError('INVALID_STATE', 'Referenced record is missing or still in use');
  if (code === '23514' || code === '23502' || code === '22P02' || code === '22001') return new AppError('VALIDATION', 'Value rejected by data constraint');
  return null;
}
