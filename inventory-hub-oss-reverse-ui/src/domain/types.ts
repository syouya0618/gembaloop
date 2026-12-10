/** Shared domain types (server, browser demo and tests). All timestamps are ISO-8601 strings. */

export const ROLES = ["admin", "worker", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const SESSION_STATUSES = ["active", "closed", "exported"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export type LineOrigin = "planned" | "manual" | "import";

export interface Me {
  id: string;
  loginId: string;
  displayName: string;
  role: Role;
  locale: "ja" | "en" | null;
  theme: "light" | "dark" | "system" | null;
}

export interface CustomField {
  key: string;
  label: string;
}

export interface WorkspaceSettings {
  name: string;
  defaultLocale: "ja" | "en";
  retentionDays: number;
  customFields: CustomField[];
  version: number;
}

export interface CountSession {
  id: string;
  name: string;
  status: SessionStatus;
  dueDate: string | null;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
  closedAt: string | null;
  exportedAt: string | null;
  deletedAt: string | null;
  deleteReason: string | null;
  version: number;
}

export interface CountLine {
  id: string;
  sessionId: string;
  itemId: string | null;
  sku: string;
  skuKey: string;
  name: string;
  category: string | null;
  location: string | null;
  unit: string;
  /** null = not counted yet; 0 = counted and nothing was there. */
  quantity: number | null;
  note: string | null;
  extra: Record<string, string>;
  origin: LineOrigin;
  createdById: string;
  createdByName: string | null;
  countedByName: string | null;
  countedAt: string | null;
  updatedAt: string;
  updatedByName: string | null;
  version: number;
  deletedAt: string | null;
  deletedById: string | null;
  deletedByName: string | null;
}

export interface MasterEntry {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  version: number;
}

export interface Item {
  id: string;
  sku: string;
  name: string;
  unit: string;
  categoryId: string | null;
  categoryName: string | null;
  locationId: string | null;
  locationName: string | null;
  barcode: string | null;
  note: string | null;
  isActive: boolean;
  sortOrder: number;
  version: number;
}

export interface GroupProgress {
  key: string;
  total: number;
  counted: number;
}

export interface SessionStats {
  total: number;
  counted: number;
  pending: number;
  /** Lines prepared in advance as counting targets (from the item master or an import). */
  plannedTotal: number;
  plannedCounted: number;
  /** null when there are no planned targets: a percentage would have no basis. */
  progressPercent: number | null;
  duplicateGroups: number;
  unreviewedDuplicateGroups: number;
  byCategory: GroupProgress[];
  byLocation: GroupProgress[];
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type LineStateFilter = "all" | "pending" | "counted";

export interface LineQuery {
  q?: string;
  category?: string;
  location?: string;
  state?: LineStateFilter;
  page?: number;
  pageSize?: number;
}
