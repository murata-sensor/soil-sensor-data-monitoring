/// <reference lib="webworker" />

import { getMessaging, onBackgroundMessage } from "firebase/messaging/sw";
import { batteryFirebaseApp, showBatteryPush } from "./batteryPushState";

declare const self: ServiceWorkerGlobalScope;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const appUrl = new URL(import.meta.env.BASE_URL, self.location.origin).href;
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = clients.find((client) => client.url.startsWith(appUrl));
    if (existing) await existing.focus();
    else await self.clients.openWindow(appUrl);
  })());
});

onBackgroundMessage(getMessaging(batteryFirebaseApp()), async ({ data, messageId }) => {
  await showBatteryPush(self.registration, data, messageId);
});
