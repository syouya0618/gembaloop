import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { z } from "zod";

const capabilities = z.object({ data: z.object({ product: z.literal("gemba-loop"), contractVersion: z.literal(1), instanceId: z.uuid(), scopes: z.array(z.string()).max(1) }) });
const item = z.object({
  title: z.string().min(1).max(200), status: z.enum(["open", "in_progress", "review", "done"]),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  locationId: z.uuid(), id: z.string().min(1).max(200),
});
const page = z.object({ data: z.array(item).max(25), page: z.literal(1), pageSize: z.literal(25), total: z.number().int().min(0) });

type Peer = { origin: URL; instance: string; token: string };
const empty = (status: "disabled" | "unavailable" | "revoked") => ({ status, improvements: [], truncated: false });
const deadline = 3500;
class PeerDenied extends Error {}

export function peerFromEnv(env: Record<string, string | undefined>): Peer | null {
  const { IH_GEMBA_READ_ORIGIN: raw, IH_GEMBA_READ_INSTANCE: id, IH_GEMBA_READ_TOKEN: token } = env;
  const instance = z.uuid().safeParse(id);
  if (!raw || !instance.success || !token || !/^glp_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const origin = new URL(raw);
    // Deliberately private LAN-only proof: exact operator-specified, DNS HTTPS origin, no HTTP override.
    if (raw !== origin.origin || origin.protocol !== "https:" || isIP(origin.hostname) || !origin.hostname.includes(".")) return null;
    return { origin, instance: instance.data, token };
  } catch {
    return null;
  }
}

function privateV4(value: string): boolean {
  if (isIP(value) !== 4) return false;
  const [a, b = 0] = value.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

async function peerRequest(peer: Peer, path: string, signal: AbortSignal): Promise<unknown> {
  const addresses = await lookup(peer.origin.hostname, { family: 4, all: true, verbatim: true });
  if (signal.aborted) throw new Error("Unavailable");
  if (!addresses.length || addresses.some(({ address }) => !privateV4(address))) throw new Error("Unavailable");
  const pinned = addresses[0]!.address;
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, peer.origin), {
      method: "GET", agent: false, rejectUnauthorized: true, signal,
      headers: { Authorization: "Bearer " + peer.token, Accept: "application/json", "User-Agent": "inventory-hub-open-factory-link/1" },
      lookup: (_host, opts, callback) => {
        if (opts.all) callback(null, [{ address: pinned, family: 4 }]); else callback(null, pinned, 4);
      },
    }, (res) => {
      if (res.statusCode !== 200 || !/^application\/json\b/i.test(String(res.headers["content-type"]))) {
        res.destroy();
        reject(res.statusCode === 401 || res.statusCode === 403 ? new PeerDenied() : new Error("Unavailable"));
        return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 65536) { reject(new Error("Unavailable")); req.destroy(); return; }
        chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(new Error("Unavailable")); }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

/** Fixed two GETs on demand, no browser token, stored data, retries or fallback data. */
export async function getSharedImprovements(inventoryInstanceId: string, locationId: string,
  peer: Peer | null = peerFromEnv(process.env),
  read: typeof peerRequest = peerRequest,
) {
  if (!peer) return empty("disabled");
  const signal = AbortSignal.timeout(deadline);
  const base = "/api/v1/integrations/open-factory";
  const query = new URLSearchParams({ inventoryInstanceId, locationId, page: "1", pageSize: "25" });
  const task = async () => {
    const caps = capabilities.parse(await read(peer, base + "/capabilities", signal)).data;
    if (caps.instanceId !== peer.instance || caps.scopes[0] !== "improvement:read") return empty("unavailable");
    const result = page.parse(await read(peer, base + "/issues?" + query, signal));
    if (result.data.some((entry) => entry.locationId !== locationId)) return empty("unavailable");
    return {
      status: "available" as const,
      improvements: result.data.map(({ id, title, status, dueDate }) => ({ id, title, status, dueDate })),
      truncated: result.total > result.data.length,
    };
  };
  try {
    return await Promise.race([task(), new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("Unavailable")), { once: true }))]);
  } catch (error) {
    return empty(error instanceof PeerDenied ? "revoked" : "unavailable");
  }
}
