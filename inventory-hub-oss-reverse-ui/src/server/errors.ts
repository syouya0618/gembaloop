/**
 * Errors returned to API clients. `code` values are stable and translated on the client
 * (see src/i18n/messages: errors.*). Messages never contain SQL, stack traces or secrets.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(status: number, code: string, message?: string, details?: Record<string, unknown>) {
    super(message ?? code);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const unauthenticated = () => new AppError(401, "unauthenticated");
export const forbidden = (code = "forbidden") => new AppError(403, code);
export const notFound = (code = "not_found") => new AppError(404, code);
export const validation = (details?: Record<string, unknown>) => new AppError(422, "validation", "validation", details);
export const conflict = (code: string, details?: Record<string, unknown>) => new AppError(409, code, code, details);

/** Business rule codes raised by database triggers (RAISE 'IH_RULE:<code>'). */
const RULE_STATUS: Record<string, number> = {
  forbidden: 403,
  not_owner: 403,
  self_role_change: 409,
  last_admin: 409,
  immutable_column: 422,
  invalid_change: 422,
  invalid_status: 409,
  invalid_transition: 409,
  session_not_found: 404,
  session_deleted: 409,
  session_not_editable: 409,
  session_locked: 409,
  session_not_closed: 409,
  export_missing: 409,
  export_immutable: 409,
  retention_expired: 410,
  line_deleted: 409,
  audit_append_only: 403,
  audit_secret_key: 500,
  setup_already_done: 410,
  setup_code_missing: 400,
  setup_code_invalid: 400,
  setup_code_locked: 429,
  invitation_invalid: 410,
  login_id_taken: 409,
  reset_invalid: 410,
  user_inactive: 403,
};

interface PgLikeError {
  code?: string;
  message?: string;
  constraint?: string;
}

export function ruleCodeOf(error: unknown): string | null {
  const message = (error as PgLikeError | undefined)?.message ?? "";
  const match = /IH_RULE:([a-z_]+)/.exec(message);
  return match?.[1] ?? null;
}

/** Converts database / driver errors into AppError without leaking internals. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const rule = ruleCodeOf(error);
  if (rule) return new AppError(RULE_STATUS[rule] ?? 409, rule);
  const e = (error ?? {}) as PgLikeError;
  switch (e.code) {
    case "23505":
      return new AppError(409, "duplicate", "duplicate", e.constraint ? { constraint: e.constraint } : undefined);
    case "23514":
    case "22001":
    case "22P02":
    case "22003":
      return new AppError(422, "validation");
    case "23503":
      return new AppError(409, "reference_missing");
    case "42501":
      return new AppError(403, "forbidden");
    case "57014":
      return new AppError(503, "timeout");
    case "40001":
    case "40P01":
      return new AppError(409, "retry");
    case "08000":
    case "08001":
    case "08003":
    case "08006":
    case "57P01":
    case "ECONNREFUSED":
    case "ETIMEDOUT":
    case "ENOTFOUND":
      return new AppError(503, "database_unavailable");
    default:
      return new AppError(500, "internal");
  }
}
