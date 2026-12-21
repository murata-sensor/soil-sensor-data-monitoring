import { getApps, initializeApp } from "firebase/app";

const APP_NAME = "soil-battery-push";
const CACHE_NAME = `${APP_NAME}:${import.meta.env.BASE_URL}`;
const BINDING_PATH = `${import.meta.env.BASE_URL}__battery_push_binding`;
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim(),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim(),
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim(),
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim(),
};

export interface BatteryPushBinding {
  browserId: string;
  email: string;
}

export const batteryVapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY?.trim();
export const batteryPushConfigured = Boolean(batteryVapidKey && Object.values(firebaseConfig).every(Boolean));

export function batteryFirebaseApp() {
  if (!batteryPushConfigured) throw new Error("Web プッシュの Firebase 設定が不足しています。");
  return getApps().find((app) => app.name === APP_NAME) ?? initializeApp(firebaseConfig, APP_NAME);
}

export async function readBatteryPushBinding(): Promise<BatteryPushBinding | null> {
  if (typeof caches === "undefined") return null;
  const response = await caches.match(BINDING_PATH, { cacheName: CACHE_NAME });
  if (!response) return null;
  const stored: unknown = await response.json();
  if (!stored || typeof stored !== "object"
      || !("email" in stored) || typeof stored.email !== "string"
      || !("browserId" in stored) || typeof stored.browserId !== "string") {
    throw new Error("端末の通知設定を読み込めませんでした。");
  }
  return { email: stored.email, browserId: stored.browserId };
}

export async function saveBatteryPushBinding(binding: BatteryPushBinding): Promise<void> {
  const cache = await caches.open(CACHE_NAME);
  await cache.put(BINDING_PATH, new Response(JSON.stringify(binding)));
}

export async function clearBatteryPushBinding(): Promise<boolean> {
  return typeof caches !== "undefined" && await caches.delete(CACHE_NAME);
}

const pushMessages = new Map([
  ["low", "電池がしきい値を下回った機器があります。ダッシュボードで確認してください。"],
  ["recovered", "機器の電池がしきい値以上に戻りました。"],
  ["test", "この端末で測定値の通知を受け取れます。"],
  ["vwc-low", "VWC が下限を下回った機器があります。ダッシュボードで確認してください。"],
  ["vwc-high", "VWC が上限を上回った機器があります。ダッシュボードで確認してください。"],
  ["vwc-low-recovered", "機器の VWC が下限以上に戻りました。"],
  ["vwc-high-recovered", "機器の VWC が上限以下に戻りました。"],
  ["ec-low", "Bulk EC が下限を下回った機器があります。ダッシュボードで確認してください。"],
  ["ec-high", "Bulk EC が上限を上回った機器があります。ダッシュボードで確認してください。"],
  ["ec-low-recovered", "機器の Bulk EC が下限以上に戻りました。"],
  ["ec-high-recovered", "機器の Bulk EC が上限以下に戻りました。"],
  ["vwc-coco-low", "VWC（ココピート）が下限を下回った機器があります。"],
  ["vwc-coco-high", "VWC（ココピート）が上限を上回った機器があります。"],
  ["vwc-coco-low-recovered", "機器の VWC（ココピート）が下限以上に戻りました。"],
  ["vwc-coco-high-recovered", "機器の VWC（ココピート）が上限以下に戻りました。"],
  ["vwc-rock-low", "VWC（ロックウール）が下限を下回った機器があります。"],
  ["vwc-rock-high", "VWC（ロックウール）が上限を上回った機器があります。"],
  ["vwc-rock-low-recovered", "機器の VWC（ロックウール）が下限以上に戻りました。"],
  ["vwc-rock-high-recovered", "機器の VWC（ロックウール）が上限以下に戻りました。"],
  ["ec-pore-low", "EC（間隙水）が下限を下回った機器があります。"],
  ["ec-pore-high", "EC（間隙水）が上限を上回った機器があります。"],
  ["ec-pore-low-recovered", "機器の EC（間隙水）が下限以上に戻りました。"],
  ["ec-pore-high-recovered", "機器の EC（間隙水）が上限以下に戻りました。"],
  ["ec-pore-coco-low", "EC（ココピート間隙水）が下限を下回った機器があります。"],
  ["ec-pore-coco-high", "EC（ココピート間隙水）が上限を上回った機器があります。"],
  ["ec-pore-coco-low-recovered", "機器の EC（ココピート間隙水）が下限以上に戻りました。"],
  ["ec-pore-coco-high-recovered", "機器の EC（ココピート間隙水）が上限以下に戻りました。"],
  ["temperature-low", "土壌温度が下限を下回った機器があります。"],
  ["temperature-high", "土壌温度が上限を上回った機器があります。"],
  ["temperature-low-recovered", "機器の土壌温度が下限以上に戻りました。"],
  ["temperature-high-recovered", "機器の土壌温度が上限以下に戻りました。"],
]);

export async function showBatteryPush(
  registration: Pick<ServiceWorkerRegistration, "showNotification">, data: Record<string, string> | undefined, tag?: string,
  email?: string,
): Promise<boolean> {
  const binding = await readBatteryPushBinding();
  if (!binding || binding.browserId !== data?.browserId || (email && email !== binding.email)) return false;
  const message = pushMessages.get(data.kind);
  if (!message) return false;
  await registration.showNotification("Soil Sensor Monitor", { body: message, tag });
  return true;
}
