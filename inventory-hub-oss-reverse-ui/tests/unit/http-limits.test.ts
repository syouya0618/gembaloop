import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { toAppError } from "../../src/server/errors.ts";
import { clientAddress, rateLimit, readBodyLimited, resetRateLimits } from "../../src/server/http.ts";

function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost:3000/api/v1/auth/login", { method: "POST", headers });
}

function code(fn: () => void): string {
  try {
    fn();
    return "ok";
  } catch (error) {
    return toAppError(error).code;
  }
}

function stream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

describe("client address behind a proxy", () => {
  it("uses the rightmost X-Forwarded-For entry (the one the trusted proxy appended)", () => {
    const req = request({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" });
    expect(clientAddress(req, true)).toBe("203.0.113.7");
  });

  it("ignores the header when no proxy is trusted", () => {
    expect(clientAddress(request({ "x-forwarded-for": "203.0.113.7" }), false)).toBeNull();
  });
});

describe("rate limiting without a trusted proxy", () => {
  beforeEach(() => resetRateLimits());

  it("limits per subject, so one attacked login ID does not lock out the others", () => {
    for (let i = 0; i < 3; i += 1) expect(code(() => rateLimit(request(), "t1", 3, 60_000, "alice"))).toBe("ok");
    expect(code(() => rateLimit(request(), "t1", 3, 60_000, "alice"))).toBe("too_many_attempts");
    expect(code(() => rateLimit(request(), "t1", 3, 60_000, "bob"))).toBe("ok");
  });

  it("still has a shared ceiling per endpoint that protects password hashing", () => {
    let blocked = 0;
    for (let i = 0; i < 40; i += 1) {
      if (code(() => rateLimit(request(), "t2", 3, 60_000, `user-${i}`)) === "too_many_attempts") blocked += 1;
    }
    expect(blocked).toBe(10); // ceiling = 3 × 10
  });
});

describe("request body limit", () => {
  it("rejects a chunked body as soon as it exceeds the limit", async () => {
    await expect(readBodyLimited(stream(["a".repeat(600), "b".repeat(600)]), 1000)).rejects.toMatchObject({ code: "payload_too_large" });
  });

  it("ignores a leading byte order mark, like Request.text()", async () => {
    await expect(readBodyLimited(stream(["\uFEFF", '{"a":1}']), 1000)).resolves.toBe('{"a":1}');
  });

  it("returns the full body when it fits", async () => {
    await expect(readBodyLimited(stream(['{"a":', "1}"]), 1000)).resolves.toBe('{"a":1}');
  });
});
