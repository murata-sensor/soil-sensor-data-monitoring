/**
 * Read the registry and measurement sheets through the authorized GAS proxy.
 */

import { getValidIdToken } from "../auth/google";
import { requireProxyUrl } from "../releaseConfig";
import { toNormalized, type NormalizedField, type NormalizedRow } from "../adapters";
import type { DeviceReplacement } from "../deviceReplacements";
import { parseTs } from "../settings";
import type {
  AclRow, EventRow, SourceRow, Theme, UserRow,
} from "../types";
import type { LayoutConfig } from "../layoutConfig";
import { parseLayoutConfig, parseThemeConfig } from "../configValidation";

async function postProxy<T>(idToken: string, body: Record<string, string | undefined>) {
  const url = requireProxyUrl(import.meta.env.VITE_GAS_PROXY_URL);
  const response = await fetch(url, {
    method: "POST",
    body: JSON.stringify({ ...body, idToken: await getValidIdToken(idToken) }),
  });
  if (!response.ok) throw new Error(`proxy ${response.status}`);
  return await response.json() as T & { ok: boolean; error?: string };
}

function toObjects<T>(values: string[][]): T[] {
  if (!values.length) return [];
  const [header, ...rows] = values;
  return rows.map((r) => {
    const obj: Record<string, string> = {};
    header.forEach((h, i) => { obj[h] = (r[i] ?? "").toString(); });
    return obj as unknown as T;
  });
}

function parseBool(v: string | boolean | undefined): boolean {
  if (typeof v === "boolean") return v;
  if (!v) return false;
  return /^(true|1|yes|y)$/i.test(v.trim());
}

function normalizeEmail(value: string | undefined): string {
  return (value || "").trim().toLowerCase();
}

function normalizeSourceId(value: string | undefined): string {
  return (value || "").trim().toLowerCase();
}

// ─── registry reads ─────────────────────────────────────────────────────────

/** Result of loading all registry sheets at once. */
export interface RegistryData {
  sources: SourceRow[];
  users: UserRow[];
  acl: AclRow[];
  theme: Theme | null;
  layouts: LayoutConfig[];
  batteryMonitoring?: boolean;
}

export async function loadAllRegistry(idToken: string): Promise<RegistryData> {
  const json = await postProxy<{
    sources?: string[][];
    users?: string[][];
    acl?: string[][];
    theme?: string[][];
    layouts?: string[][];
    batteryMonitoring?: boolean;
  }>(idToken, { action: "registry" });
  if (json.ok !== true) {
    if (json.error === "user_not_registered") {
      throw new UserNotRegisteredError();
    }
    throw new Error(json.error || "proxy registry denied");
  }
  return {
    sources: parseSources(toObjects<Record<string, string>>(json.sources ?? [])),
    users: parseUsers(toObjects<Record<string, string>>(json.users ?? [])),
    acl: parseAcl(toObjects<Record<string, string>>(json.acl ?? [])),
    theme: parseTheme(json.theme ?? []),
    layouts: parseLayouts(json.layouts ?? []),
    batteryMonitoring: json.batteryMonitoring === true,
  };
}

export class UserNotRegisteredError extends Error {
  constructor() {
    super("user_not_registered");
    this.name = "UserNotRegisteredError";
  }
}

function parseUsers(raw: Record<string, string>[]): UserRow[] {
  return raw.map((r) => ({
    email: normalizeEmail(r.email),
    role: ((r.role || "viewer").trim().toLowerCase() as UserRow["role"]),
    enabled: parseBool(r.enabled),
  })).filter((u) => u.email);
}

function parseSources(raw: Record<string, string>[]): SourceRow[] {
  return raw.flatMap<SourceRow>((r) => {
    const sourceId = (r.sourceId || "").trim();
    const spreadsheetId = (r.spreadsheetId || "").trim();
    const accessMode = (r.accessMode || "").trim().toLowerCase() || "direct";
    const headerRow = r.headerRow?.trim() ? Number(r.headerRow) : 1;
    const tz = (r.tz || "").trim() || "Asia/Tokyo";
    if (!sourceId || !spreadsheetId
      || (accessMode !== "direct" && accessMode !== "proxy")
      || !Number.isSafeInteger(headerRow) || headerRow < 1) return [];
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
    } catch {
      return [];
    }
    return [{
      sourceId, displayName: (r.displayName || r.sourceId || "").trim(),
      spreadsheetId, sheetName: (r.sheetName || "Sheet1").trim(), headerRow,
      siteId: (r.siteId || "").trim(), tz, accessMode,
      enabled: parseBool(r.enabled), notes: r.notes || undefined,
    }];
  });
}

function parseAcl(raw: Record<string, string>[]): AclRow[] {
  return raw.map((r) => ({
    email: normalizeEmail(r.email),
    sourceId: (r.sourceId || "").trim(),
    permission: "read" as const,
  })).filter((a) => a.email && a.sourceId);
}

export function parseSourceEvents(values: string[][]): { events: EventRow[]; replacements: DeviceReplacement[] } {
  const raw = toObjects<Record<string, string>>(values);
  const events = raw.map((r) => ({
    date: r.date,
    label: r.label,
    color: r.color || undefined,
    deviceId: r.deviceId ? r.deviceId.trim() : undefined,
    enabled: r.enabled ? r.enabled.trim().toUpperCase() !== "FALSE" : true,
  })).filter((e) => e.date && e.label && e.enabled !== false);
  const replacements = raw.filter((r) => {
    const oldId = r.oldDeviceId?.trim();
    const newId = r.newDeviceId?.trim();
    return oldId && newId && oldId !== newId
      && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(r.date?.trim() ?? "")
      && Number.isFinite(parseTs(r.date));
  }).map((r) => ({
    oldDeviceId: r.oldDeviceId.trim(),
    newDeviceId: r.newDeviceId.trim(),
    effectiveFrom: r.date.trim(),
  }));
  return { events, replacements };
}

/**
 * Load events from a data-source spreadsheet's `events` sheet.
 * Returns [] if the sheet does not exist.
 */
export async function loadSourceEvents(
  source: SourceRow,
  idToken: string,
): Promise<{ events: EventRow[]; replacements: DeviceReplacement[] }> {
  const json = await postProxy<{ values?: string[][] }>(idToken, { sourceId: source.sourceId, sheetName: "events" });
  if (json.ok !== true) {
    if (json.error === "sheetName not found") return { events: [], replacements: [] };
    throw new Error(json.error || "proxy denied");
  }
  return parseSourceEvents(json.values ?? []);
}

function parseTheme(rows: string[][]): Theme | null {
  if (rows.length < 2) return null;
  const json = rows[1]?.[1];
  if (!json) return null;
  try { return parseThemeConfig(JSON.parse(json)); } catch { return null; }
}

export function parseLayouts(rows: string[][]): LayoutConfig[] {
  if (rows.length < 2) return [];
  const configs: LayoutConfig[] = [];
  for (let i = 1; i < rows.length; i++) {
    const [, json, year] = rows[i];
    if (!json) continue;
    try {
      const cfg = parseLayoutConfig(JSON.parse(json));
      if (cfg && (!year || /^\d{4}$/.test(year.trim()))) {
        configs.push({ ...cfg, year: year?.trim() ? Number(year.trim()) : undefined });
      }
    } catch { /* skip malformed */ }
  }
  return configs;
}

// ─── per-source data reads ──────────────────────────────────────────────────

export type DataSourceResult = {
  source: SourceRow;
  sheetName: string;
  sheetNames: string[];
} & (
  | { fields: NormalizedField[]; rows: NormalizedRow[]; error?: never }
  | { error: string }
);

export async function loadDataSource(
  source: SourceRow,
  idToken: string,
  preferredSheetName?: string,
): Promise<DataSourceResult> {
  const json = await postProxy<{ values?: string[][]; sheetName?: string; sheetNames?: string[] }>(idToken, {
    action: "measurements", sourceId: source.sourceId, preferredSheetName,
  });
  const headerError = json.ok === true ? null
    : json.error === "measurement timestamp header not found"
      ? "測定時刻の列が見つかりません。ヘッダー行に ts、Date、または date を指定してください。"
      : json.error === "measurement metric header not found"
        ? "読み取れる測定項目の列が見つかりません。列名と単位を確認してください。"
        : null;
  if (json.ok !== true && !headerError) throw new Error(json.error || "proxy denied");
  const { sheetName, sheetNames } = json;
  if (typeof sheetName !== "string" || !Array.isArray(sheetNames) || !sheetNames.includes(sheetName)) {
    throw new Error("接続先の閲覧 Proxy を、列名での測定データ読み取りに対応した公開版へ更新してください。");
  }
  const result = { source, sheetName, sheetNames };
  if (headerError) return { ...result, error: headerError };
  if (!Array.isArray(json.values)) throw new Error("閲覧 Proxy の測定データの形式が正しくありません。");
  return { ...result, ...toNormalized(json.values) };
}

// ─── access-control helper ─────────────────────────────────────────────────

export function resolveAllowedSources(
  email: string,
  sources: SourceRow[],
  users: UserRow[],
  acl: AclRow[],
): SourceRow[] {
  const e = normalizeEmail(email);
  const user = users.find((u) => normalizeEmail(u.email) === e);
  if (!user || !user.enabled) return [];
  const enabled = sources.filter((s) => s.enabled);
  if (user.role === "admin") return enabled;
  const allowed = new Set<string>();
  for (const a of acl) {
    if (normalizeEmail(a.email) !== e) continue;
    if ((a.sourceId || "").trim() === "*") return enabled;
    allowed.add(normalizeSourceId(a.sourceId));
  }
  return enabled.filter((s) => allowed.has(normalizeSourceId(s.sourceId)));
}
