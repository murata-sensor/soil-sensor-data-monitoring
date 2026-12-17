import { afterEach, expect, it, vi } from "vitest";
import { showBatteryPush } from "../batteryPushState";

afterEach(() => vi.unstubAllGlobals());

it("displays pushes only for the current browser binding and drops them after logout", async () => {
  const match = vi.fn(async () => new Response(JSON.stringify({
    email: "viewer@example.test", browserId: "active-binding",
  })));
  vi.stubGlobal("caches", { match });
  const showNotification = vi.fn(async () => {});
  const browser = { showNotification };
  await expect(showBatteryPush(browser, { browserId: "other-binding", kind: "low" })).resolves.toBe(false);
  await expect(showBatteryPush(browser, { browserId: "active-binding", kind: "low" }, "test",
    "other@example.test")).resolves.toBe(false);
  expect(showNotification).not.toHaveBeenCalled();

  await expect(showBatteryPush(browser, { browserId: "active-binding", kind: "low" }, "test")).resolves.toBe(true);
  expect(showNotification).toHaveBeenCalledWith("Soil Sensor Monitor",
    { body: expect.stringContaining("しきい値を下回った"), tag: "test" });

  vi.stubGlobal("caches", { match: vi.fn(async () => undefined) });
  await expect(showBatteryPush(browser, { browserId: "active-binding", kind: "recovered" })).resolves.toBe(false);
  expect(showNotification).toHaveBeenCalledTimes(1);
});
