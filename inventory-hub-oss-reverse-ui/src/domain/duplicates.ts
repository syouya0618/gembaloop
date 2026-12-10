import type { CountLine } from "./types.ts";

export interface DuplicateGroup {
  skuKey: string;
  sku: string;
  name: string;
  lines: CountLine[];
  /** Total of counted quantities (informational only; never merged automatically). */
  countedTotal: number;
  /** True when the lines differ in location or category, i.e. probably intentional splits. */
  spansLocations: boolean;
  signature: string;
  reviewed: boolean;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export interface DuplicateReview {
  skuKey: string;
  signature: string;
  reviewedByName: string | null;
  reviewedAt: string;
  note: string | null;
}

/**
 * Groups live lines that share the same normalised SKU. Groups are only *candidates*:
 * the same item legitimately appears in several locations. Nothing is merged or deleted here.
 */
export async function groupDuplicates(lines: CountLine[], reviews: DuplicateReview[] = []): Promise<DuplicateGroup[]> {
  const bySku = new Map<string, CountLine[]>();
  for (const line of lines) {
    if (line.deletedAt) continue;
    const list = bySku.get(line.skuKey) ?? [];
    list.push(line);
    bySku.set(line.skuKey, list);
  }
  const reviewMap = new Map(reviews.map((r) => [r.skuKey, r]));
  const groups: DuplicateGroup[] = [];
  for (const [key, group] of bySku) {
    if (group.length < 2) continue;
    group.sort((a, b) => (a.location ?? "").localeCompare(b.location ?? "") || a.id.localeCompare(b.id));
    const signature = await duplicateSignature(group);
    const review = reviewMap.get(key);
    const reviewed = review?.signature === signature;
    const first = group[0] as CountLine;
    groups.push({
      skuKey: key,
      sku: first.sku,
      name: first.name,
      lines: group,
      countedTotal: group.reduce((sum, l) => sum + (l.quantity ?? 0), 0),
      spansLocations: new Set(group.map((l) => l.location ?? "")).size > 1 || new Set(group.map((l) => l.category ?? "")).size > 1,
      signature,
      reviewed,
      reviewedByName: reviewed ? (review?.reviewedByName ?? null) : null,
      reviewedAt: reviewed ? (review?.reviewedAt ?? null) : null,
      reviewNote: reviewed ? (review?.note ?? null) : null,
    });
  }
  groups.sort((a, b) => Number(a.reviewed) - Number(b.reviewed) || a.skuKey.localeCompare(b.skuKey));
  return groups;
}

/**
 * A review stays valid only while the group is unchanged. Any edit (new line, deleted line,
 * changed quantity → new version) changes the signature and the group needs a new review.
 */
export async function duplicateSignature(group: Pick<CountLine, "id" | "version">[]): Promise<string> {
  const material = group
    .map((l) => `${l.id}:${l.version}`)
    .sort()
    .join("|");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
