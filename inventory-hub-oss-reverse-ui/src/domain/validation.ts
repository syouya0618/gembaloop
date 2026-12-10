import { z } from "zod";

/**
 * Input schemas shared by the API (authoritative) and the forms (instant feedback).
 * Objects are strict: unknown keys are rejected so clients cannot smuggle fields such as "role".
 */

// Control characters (except tab/newline in multi-line notes) are never valid in user text.
// biome-ignore lint/suspicious/noControlCharactersInRegex: this pattern exists to reject control characters
const NO_CONTROL = /^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]*$/;

export const text = (max: number, min = 1) =>
  z.string().trim().min(min, { error: "required" }).max(max, { error: "too_long" }).regex(NO_CONTROL, { error: "invalid_characters" });

export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: "too_long" })
    .regex(NO_CONTROL, { error: "invalid_characters" })
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

export const quantity = z
  .number({ error: "quantity_invalid" })
  .int({ error: "quantity_integer" })
  .min(0, { error: "quantity_negative" })
  .max(999_999_999, { error: "quantity_too_large" })
  .nullable();

export const uuid = z.uuid({ error: "invalid_id" });
export const version = z.number().int().min(1);
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "invalid_date" })
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), { error: "invalid_date" });

export const loginId = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._@+-]{2,63}$/, { error: "login_id_format" });

export const password = z
  .string()
  .min(10, { error: "password_too_short" })
  .max(200, { error: "too_long" })
  .refine((v) => v.trim().length >= 10, { error: "password_too_short" });

export const displayName = text(60);
export const role = z.enum(["admin", "worker", "viewer"]);
export const locale = z.enum(["ja", "en"]);
export const theme = z.enum(["light", "dark", "system"]);

export const extraValues = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,29}$/), z.string().trim().max(200).regex(NO_CONTROL)).default({});

export const lineFields = {
  itemId: uuid
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  sku: text(64),
  name: text(120),
  category: optionalText(60),
  location: optionalText(60),
  unit: text(20),
  quantity,
  note: optionalText(500),
  extra: extraValues,
};

export const createLineInput = z.strictObject({
  ...lineFields,
  clientRequestId: uuid,
});
export type CreateLineInput = z.infer<typeof createLineInput>;

export const updateLineInput = z.strictObject({
  ...lineFields,
  expectedVersion: version,
});
export type UpdateLineInput = z.infer<typeof updateLineInput>;

/** Quick quantity change from the list (+/-, set to 0, clear). */
export const setQuantityInput = z.strictObject({
  quantity,
  expectedVersion: version,
});

export const versionOnlyInput = z.strictObject({ expectedVersion: version });

export const createSessionInput = z.strictObject({
  name: text(80),
  dueDate: isoDate
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  note: optionalText(500),
  /** "items": prepare one not-yet-counted line per active item of the master. */
  prepare: z.enum(["none", "items"]).default("none"),
});

export const updateSessionInput = z.strictObject({
  name: text(80),
  dueDate: isoDate
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  note: optionalText(500),
  expectedVersion: version,
});

export const deleteSessionInput = z.strictObject({
  confirmName: z.string(),
  reason: text(500),
  expectedVersion: version,
});

export const closeSessionInput = z.strictObject({
  expectedVersion: version,
  /** Must be true when lines are still not counted; the UI shows the count first. */
  acknowledgePending: z.boolean().default(false),
});

export const masterKind = z.enum(["categories", "locations", "units"]);
export type MasterKind = z.infer<typeof masterKind>;

export const masterInput = z.strictObject({
  name: text(60),
  isActive: z.boolean().default(true),
});

export const masterUpdateInput = z.strictObject({
  name: text(60),
  isActive: z.boolean(),
  expectedVersion: version,
});

export const reorderInput = z.strictObject({
  ids: z.array(uuid).min(1).max(500),
});

export const itemInput = z.strictObject({
  sku: text(64),
  name: text(120),
  unit: text(20),
  categoryId: uuid
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  locationId: uuid
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  barcode: optionalText(64),
  note: optionalText(500),
  isActive: z.boolean().default(true),
});

export const itemUpdateInput = itemInput.extend({ expectedVersion: version });

export const customFieldsInput = z
  .array(
    z.strictObject({
      key: z
        .string()
        .regex(/^[a-z][a-z0-9_]{0,29}$/, { error: "field_key_format" })
        // Same words the audit log refuses as JSON keys (db: ih_audit); keeps keys usable everywhere.
        .refine((k) => !/password|token|secret|hash|cookie/.test(k), { error: "field_key_reserved" }),
      label: text(40),
    }),
  )
  .max(5)
  .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, { error: "field_key_duplicate" });

export const workspaceInput = z.strictObject({
  name: text(80),
  defaultLocale: locale,
  retentionDays: z.number().int().min(1).max(3650),
  customFields: customFieldsInput,
  expectedVersion: version,
});

export const loginInput = z.strictObject({
  loginId: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(200),
});

export const setupInput = z.strictObject({
  setupCode: z.string().trim().min(5).max(40),
  workspaceName: text(80),
  loginId,
  displayName,
  password,
  locale,
});

export const invitationInput = z.strictObject({
  loginId,
  displayName: displayName
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  role,
});

export const acceptInvitationInput = z.strictObject({
  token: z.string().min(20).max(100),
  displayName,
  password,
});

export const passwordResetConsumeInput = z.strictObject({
  token: z.string().min(20).max(100),
  password,
});

export const userUpdateInput = z.strictObject({
  role,
  status: z.enum(["active", "disabled"]),
  expectedVersion: version,
});

export const profileInput = z.strictObject({
  displayName,
  locale: locale.nullable(),
  theme: theme.nullable(),
});

export const changePasswordInput = z.strictObject({
  currentPassword: z.string().min(1).max(200),
  newPassword: password,
});

export const duplicateReviewInput = z.strictObject({
  skuKey: z.string().min(1).max(64),
  signature: z.string().regex(/^[0-9a-f]{64}$/),
  note: optionalText(500),
});

export const exportCreateInput = z.strictObject({
  kind: z.enum(["final", "draft"]),
  expectedVersion: version,
});

export const lineQueryInput = z.object({
  q: z.string().trim().max(64).optional(),
  category: z.string().trim().max(60).optional(),
  location: z.string().trim().max(60).optional(),
  state: z.enum(["all", "pending", "counted"]).default("all"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});

/** Turns Zod issues into { field: code } for form display. */
export function issuesToFields(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
