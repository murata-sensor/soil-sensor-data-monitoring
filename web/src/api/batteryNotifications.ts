import { getValidIdToken } from "../auth/google";
import { requireProxyUrl } from "../releaseConfig";
import { isRecord } from "../configValidation";

export type BatteryMeasurementUnit = "V" | "%";
export type BatteryUnit = BatteryMeasurementUnit | "dS/m" | "°C";

export const soilConditions = {
  "vwc-low": { metric: "VWC（一般土壌）", limit: "下限" },
  "vwc-high": { metric: "VWC（一般土壌）", limit: "上限" },
  "ec-low": { metric: "Bulk EC", limit: "下限" },
  "ec-high": { metric: "Bulk EC", limit: "上限" },
  "vwc-coco-low": { metric: "VWC（ココピート）", limit: "下限" },
  "vwc-coco-high": { metric: "VWC（ココピート）", limit: "上限" },
  "vwc-rock-low": { metric: "VWC（ロックウール）", limit: "下限" },
  "vwc-rock-high": { metric: "VWC（ロックウール）", limit: "上限" },
  "ec-pore-low": { metric: "EC（間隙水）", limit: "下限" },
  "ec-pore-high": { metric: "EC（間隙水）", limit: "上限" },
  "ec-pore-coco-low": { metric: "EC（ココピート間隙水）", limit: "下限" },
  "ec-pore-coco-high": { metric: "EC（ココピート間隙水）", limit: "上限" },
  "temperature-low": { metric: "土壌温度", limit: "下限" },
  "temperature-high": { metric: "土壌温度", limit: "上限" },
} as const;
export type SoilCondition = keyof typeof soilConditions;

export interface BatteryRule {
  unit: BatteryUnit;
  threshold: number;
}

interface BatteryDelivery {
  lastSentAt: string | null;
  failed: boolean;
}

export type BatterySubscription = BatteryRule & BatteryDelivery;

export interface BatteryDevice {
  deviceId: string;
  value: number | null;
  measuredAt: string | null;
  subscription: BatterySubscription | null;
  inheritedDelivery?: BatteryDelivery;
  batteryValues?: Record<BatteryMeasurementUnit, number | null>;
}

export interface BatteryWarning {
  deviceId: string;
  value: number;
  unit: BatteryUnit;
  threshold: number;
  measuredAt: string;
  condition?: SoilCondition;
}

interface BatteryOption {
  unit: BatteryMeasurementUnit;
  suggestedThreshold: number | null;
}

interface BatteryNotifications {
  unit: BatteryUnit;
  suggestedThreshold: number | null;
  defaultRule?: BatteryRule | null;
  devices: BatteryDevice[];
  pushAvailable: boolean;
  available: boolean;
  conditions?: SoilCondition[];
  batteryOptions?: BatteryOption[];
}

type Request =
  | { action: "batteryNotifications"; condition?: SoilCondition }
  | { action: "batteryWarnings" }
  | { action: "saveBatteryNotification"; deviceId: string | null; threshold: number | null; unit: BatteryUnit; condition?: SoilCondition }
  | { action: "registerBatteryPush"; browserId: string; installationId: string }
  | { action: "unregisterBatteryPush" | "testBatteryPush"; browserId: string };

function isBatteryMeasurementUnit(value: unknown): value is BatteryMeasurementUnit {
  return value === "V" || value === "%";
}

function isUnit(value: unknown): value is BatteryUnit {
  return isBatteryMeasurementUnit(value) || value === "dS/m" || value === "°C";
}

export function isSoilCondition(value: unknown): value is SoilCondition {
  return typeof value === "string" && Object.hasOwn(soilConditions, value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isTimestamp(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && Number.isFinite(Date.parse(value)));
}

function isRule(value: unknown): value is BatteryRule {
  return isRecord(value) && isUnit(value.unit) && isFiniteNumber(value.threshold);
}

function isDelivery(value: unknown): value is BatteryDelivery {
  return isRecord(value) && isTimestamp(value.lastSentAt) && typeof value.failed === "boolean";
}

function isSubscription(value: unknown): value is BatterySubscription | null {
  return value === null || (isRule(value) && isDelivery(value));
}

function isBatteryValues(value: unknown): value is Record<BatteryMeasurementUnit, number | null> {
  return isRecord(value) && (value.V === null || isFiniteNumber(value.V))
    && (value["%"] === null || isFiniteNumber(value["%"]));
}

function isBatteryOption(value: unknown): value is BatteryOption {
  return isRecord(value) && isBatteryMeasurementUnit(value.unit)
    && (value.suggestedThreshold === null || isFiniteNumber(value.suggestedThreshold));
}

function isDevice(value: unknown): value is BatteryDevice {
  return isRecord(value) && typeof value.deviceId === "string"
    && (value.value === null || isFiniteNumber(value.value)) && isTimestamp(value.measuredAt)
    && isSubscription(value.subscription)
    && (value.batteryValues === undefined || isBatteryValues(value.batteryValues))
    && (value.inheritedDelivery === undefined || isDelivery(value.inheritedDelivery));
}

function isWarning(value: unknown): value is BatteryWarning {
  return isRecord(value) && typeof value.deviceId === "string" && isUnit(value.unit)
    && isFiniteNumber(value.value) && isFiniteNumber(value.threshold)
    && (value.condition === undefined || isSoilCondition(value.condition))
    && typeof value.measuredAt === "string" && isTimestamp(value.measuredAt);
}

function notificationError(code: unknown): string {
  switch (code) {
    case "notification_unavailable": return "この環境では通知サービスが有効になっていません。";
    case "notification_busy": return "通知処理が混み合っています。少し待ってから再試行してください。";
    case "notification_unknown_device": return "対象機器が見つかりません。通知設定を開き直してください。";
    case "notification_invalid_threshold": return "しきい値が有効な範囲に入っていません。";
    case "notification_unit_changed": return "測定データの単位が変わりました。通知設定を開き直してください。";
    case "notification_invalid_condition": return "対応していない通知条件です。";
    case "notification_metric_unavailable": return "このデータソースに対象の測定列がありません。";
    case "notification_test_limit": return "テスト通知は1分に1回まで送信できます。";
    case "notification_invalid_browser":
    case "notification_registration_expired": return "この端末を通知先として登録し直してください。";
    case "notification_browser_limit": return "通知先は10端末まで登録できます。使わない端末で通知を停止してください。";
    case "forbidden": return "このデータソースの通知設定を操作できません。";
    case "request denied": return "ログイン状態を確認できませんでした。もう一度ログインしてください。";
    default: return "通知サービスで処理に失敗しました。再試行してください。";
  }
}

async function request(sourceId: string, idToken: string, body: Request, signal?: AbortSignal) {
  const url = requireProxyUrl(import.meta.env.VITE_GAS_PROXY_URL);
  const response = await fetch(url, {
    method: "POST",
    body: JSON.stringify({ ...body, sourceId, idToken: await getValidIdToken(idToken) }),
    signal,
  });
  if (!response.ok) throw new Error(`通知サービスに接続できませんでした (${response.status})。`);
  const result: unknown = await response.json();
  if (!isRecord(result) || result.ok !== true) {
    throw new Error(notificationError(isRecord(result) ? result.error : undefined));
  }
  return result;
}

export async function loadBatteryNotifications(
  sourceId: string, idToken: string, signal?: AbortSignal, condition?: SoilCondition,
): Promise<BatteryNotifications> {
  const result = await request(sourceId, idToken, { action: "batteryNotifications", condition }, signal);
  if (!isUnit(result.unit) || (result.suggestedThreshold !== null && !isFiniteNumber(result.suggestedThreshold))
      || (result.defaultRule !== undefined && result.defaultRule !== null && !isRule(result.defaultRule))
      || !Array.isArray(result.devices) || !result.devices.every(isDevice)
      || typeof result.pushAvailable !== "boolean"
      || (result.available !== undefined && typeof result.available !== "boolean")
      || (result.conditions !== undefined && (!Array.isArray(result.conditions) || !result.conditions.every(isSoilCondition)))
      || (result.batteryOptions !== undefined && (!Array.isArray(result.batteryOptions)
        || result.batteryOptions.length !== 2 || !result.batteryOptions.every(isBatteryOption)
        || result.batteryOptions[0].unit === result.batteryOptions[1].unit
        || !result.batteryOptions.some((option) => option.unit === result.unit)
        || !result.devices.every((device) => device.batteryValues !== undefined)))) {
    throw new Error("通知設定を読み込めませんでした。通知サービスの設定を確認してください。");
  }
  return { unit: result.unit, suggestedThreshold: result.suggestedThreshold, defaultRule: result.defaultRule,
    devices: result.devices, pushAvailable: result.pushAvailable, available: result.available ?? true,
    conditions: result.conditions, batteryOptions: result.batteryOptions };
}

export async function loadBatteryWarnings(
  sourceId: string, idToken: string, signal?: AbortSignal,
): Promise<BatteryWarning[]> {
  const result = await request(sourceId, idToken, { action: "batteryWarnings" }, signal);
  if (!Array.isArray(result.warnings) || !result.warnings.every(isWarning)) {
    throw new Error("測定値の警告を読み込めませんでした。");
  }
  return result.warnings;
}

export async function saveBatteryNotification(
  sourceId: string, idToken: string, deviceId: string | null, unit: BatteryUnit, threshold: number | null,
  condition?: SoilCondition,
): Promise<BatterySubscription | null> {
  const result = await request(sourceId, idToken, { action: "saveBatteryNotification", deviceId, unit, threshold, condition });
  if (!isSubscription(result.subscription) || (threshold === null) !== (result.subscription === null)
    || (result.subscription && result.subscription.unit !== unit)) {
    throw new Error("通知設定の保存結果を確認できませんでした。設定を開き直して確認してください。");
  }
  return result.subscription;
}

export async function registerBatteryPush(
  sourceId: string, idToken: string, browserId: string, installationId: string,
): Promise<void> {
  const result = await request(sourceId, idToken, { action: "registerBatteryPush", browserId, installationId });
  if (result.enabled !== true) throw new Error("この端末の通知登録を確認できませんでした。");
}

export async function unregisterBatteryPush(sourceId: string, idToken: string, browserId: string): Promise<void> {
  const result = await request(sourceId, idToken, { action: "unregisterBatteryPush", browserId });
  if (result.enabled !== false) throw new Error("この端末の通知停止を確認できませんでした。");
}

export async function sendBatteryTestPush(sourceId: string, idToken: string, browserId: string): Promise<void> {
  const result = await request(sourceId, idToken, { action: "testBatteryPush", browserId });
  if (result.sent !== true) throw new Error("テスト通知の送信結果を確認できませんでした。");
}
