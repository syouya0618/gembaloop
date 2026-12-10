import { describe, expect, it } from "vitest";
import { getSharedImprovements, peerFromEnv } from "../../src/server/gemba-read.ts";

const peerId = "c228a66c-6345-419f-be16-d38aadb4313a";
const inventoryId = "c228a66c-6345-419f-be16-d38aadb4313b";
const location = "c228a66c-6345-419f-be16-d38aadb4313c";
const cfg = { IH_GEMBA_READ_ORIGIN: "https://gemba.example.test", IH_GEMBA_READ_INSTANCE: peerId, IH_GEMBA_READ_TOKEN: "glp_" + "A".repeat(43) };
const peer = peerFromEnv(cfg);
const cap = { data: { product: "gemba-loop", contractVersion: 1, instanceId: peerId, scopes: ["improvement:read"] } };
const record = { id: "a", title: "Synthetic title", status: "open", dueDate: null, locationId: location, unrelated: "private fixture" };
const page = { data: [record], page: 1, pageSize: 25, total: 1 };

describe("optional GembaLoop reader", () => {
  it("disabled by default and accepts only exact HTTPS DNS origins", async () => {
    expect(await getSharedImprovements(inventoryId, location, null)).toMatchObject({ status: "disabled" });
    expect(peerFromEnv({ ...cfg, IH_GEMBA_READ_ORIGIN: "http://gemba.example.test" })).toBeNull();
    expect(peerFromEnv({ ...cfg, IH_GEMBA_READ_ORIGIN: "https://gemba.example.test/path" })).toBeNull();
    expect(peer).not.toBeNull();
  });
  it("projects only shared fields and requests exact location", async () => {
    const paths: string[] = [];
    const output = await getSharedImprovements(inventoryId, location, peer, async (_, path) => {
      paths.push(path);
      return paths.length === 1 ? cap : page;
    });
    expect(paths[1]).toContain("inventoryInstanceId=" + inventoryId);
    expect(paths[1]).toContain("locationId=" + location);
    expect(output).toEqual({ status: "available", truncated: false, improvements: [{ id: "a", title: "Synthetic title", status: "open", dueDate: null }] });
  });
  it("does not fetch issues from the wrong peer; discards mis-scoped or unavailable data", async () => {
    let requests = 0;
    expect(await getSharedImprovements(inventoryId, location, peer, async () => {
      requests++;
      return { data: { ...cap.data, instanceId: inventoryId } };
    })).toMatchObject({ status: "unavailable", improvements: [] });
    expect(requests).toBe(1);
    expect(await getSharedImprovements(inventoryId, location, peer, async (_, path) => path.endsWith("capabilities") ? cap : {
      ...page, data: [{ ...record, locationId: inventoryId }],
    })).toMatchObject({ status: "unavailable", improvements: [] });
    expect(await getSharedImprovements(inventoryId, location, peer, async () => { throw new Error("Test unavailable"); }))
      .toMatchObject({ status: "unavailable", improvements: [] });
  });
});
