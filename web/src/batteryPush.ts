import workerUrl from "./batteryPushWorker.ts?worker&url";
import {
  batteryFirebaseApp, batteryPushConfigured, batteryVapidKey, clearBatteryPushBinding,
  readBatteryPushBinding, showBatteryPush,
} from "./batteryPushState";

const scriptUrl = () => new URL(workerUrl, location.href);
const pushScope = () => new URL("./battery-push/", scriptUrl()).href;

export function canUseBatteryPush(): boolean {
  return batteryPushConfigured && typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator
    && "Notification" in window && "PushManager" in window && "caches" in window;
}

async function waitForWorker(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.active?.state === "activated") return;
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) throw new Error("通知を受け取る機能を起動できませんでした。");
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      worker.removeEventListener("statechange", check);
    };
    const check = () => {
      if (worker.state === "activated") {
        cleanup();
        resolve();
      } else if (worker.state === "redundant") {
        cleanup();
        reject(new Error("通知を受け取る機能を有効にできませんでした。"));
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("通知を受け取る機能の起動がタイムアウトしました。"));
    }, 10000);
    worker.addEventListener("statechange", check);
    check();
  });
}

export async function requestBatteryPushRegistration(): Promise<string> {
  if (!canUseBatteryPush()) throw new Error("このブラウザーでは Web プッシュを利用できません。");
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") throw new Error("端末またはブラウザーの設定で通知を許可してください。");
  const { getMessaging, onRegistered, register, isSupported } = await import("firebase/messaging");
  if (!(await isSupported())) throw new Error("このブラウザーでは Web プッシュを利用できません。");
  const registration = await navigator.serviceWorker.register(scriptUrl(), {
    scope: pushScope(), type: import.meta.env.DEV ? "module" : "classic",
  });
  await waitForWorker(registration);
  const messaging = getMessaging(batteryFirebaseApp());
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const registered = new Promise<string>((resolve, reject) => {
      unsubscribe = onRegistered(messaging, resolve);
      timer = setTimeout(() => reject(new Error("端末の通知登録がタイムアウトしました。")), 20000);
    });
    const [, installationId] = await Promise.all([
      register(messaging, { vapidKey: batteryVapidKey, serviceWorkerRegistration: registration }), registered,
    ]);
    return installationId;
  } finally {
    clearTimeout(timer);
    unsubscribe?.();
  }
}

export async function unsubscribeBatteryBrowser(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration(pushScope());
  if (registration?.scope !== pushScope()) return;
  const subscription = await registration.pushManager.getSubscription();
  try {
    const { getMessaging, unregister } = await import("firebase/messaging");
    await unregister(getMessaging(batteryFirebaseApp()));
  } finally {
    await subscription?.unsubscribe();
  }
}

export async function watchBatteryPush(email: string, refreshWarnings: () => void): Promise<() => void> {
  if (!canUseBatteryPush()) return () => {};
  const { getMessaging, isSupported, onMessage } = await import("firebase/messaging");
  if (!(await isSupported())) return () => {};
  const normalizedEmail = email.trim().toLowerCase();
  const binding = await readBatteryPushBinding();
  if (binding && binding.email !== normalizedEmail) {
    await clearBatteryPushBinding();
    await unsubscribeBatteryBrowser();
  }
  return onMessage(getMessaging(batteryFirebaseApp()), ({ data, messageId }) => {
    void navigator.serviceWorker.getRegistration(pushScope()).then(async (registration) => {
      if (!registration || registration.scope !== pushScope()) return;
      if (await showBatteryPush(registration, data, messageId, normalizedEmail) && data?.kind !== "test") refreshWarnings();
    }).catch(() => console.error("バッテリーのプッシュ通知を表示できませんでした。"));
  });
}
