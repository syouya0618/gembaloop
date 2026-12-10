/** Fetch wrapper for the JSON API. Distinguishes HTTP errors from network failures. */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | null;
  readonly requestId: string | null;

  constructor(status: number, code: string, details: Record<string, unknown> | null, requestId: string | null) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

/**
 * No answer from the server. Usually the request never reached it (offline, DNS, server down), but a connection can
 * also break after the server committed, so the UI says "probably not saved" — never "nothing was saved". With
 * timedOut === true the outcome is unknown. Retrying is always safe: creates are idempotent (clientRequestId) and
 * edits are version-checked.
 */
export class NetworkError extends Error {
  readonly timedOut: boolean;

  constructor(timedOut = false) {
    super(timedOut ? "timeout" : "network");
    this.name = "NetworkError";
    this.timedOut = timedOut;
  }
}

export async function api<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? 20_000);
  options.signal?.addEventListener("abort", () => controller.abort());
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new NetworkError(timedOut);
  } finally {
    clearTimeout(timeout);
  }
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const err = (data as { error?: { code?: string; details?: Record<string, unknown>; requestId?: string } } | null)?.error;
    throw new ApiError(response.status, err?.code ?? "internal", err?.details ?? null, err?.requestId ?? null);
  }
  return data as T;
}

/** Downloads a server response as a file (used for exports and backups). */
export async function downloadFromApi(method: "GET" | "POST", path: string, body?: unknown): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError();
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as {
      error?: { code?: string; details?: Record<string, unknown>; requestId?: string };
    } | null;
    throw new ApiError(response.status, data?.error?.code ?? "internal", data?.error?.details ?? null, data?.error?.requestId ?? null);
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename\*=UTF-8''([^;]+)/.exec(disposition) ?? /filename="([^"]+)"/.exec(disposition);
  const fileName = match?.[1] ? decodeURIComponent(match[1]) : "download";
  saveBlob(await response.blob(), fileName);
  return fileName;
}

export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
