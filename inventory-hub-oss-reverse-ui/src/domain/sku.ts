/**
 * Normalised SKU used to compare item codes: NFKC (full-width → half-width), trimmed, upper case.
 * The database uses the identical rule in ih.sku_key_of(); tests keep them in sync.
 */
export function skuKey(sku: string): string {
  return sku.normalize("NFKC").trim().toUpperCase();
}
