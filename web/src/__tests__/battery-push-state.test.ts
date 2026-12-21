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

it("displays soil threshold and recovery messages for the registered browser", async () => {
  vi.stubGlobal("caches", { match: async () => new Response(JSON.stringify({
    email: "viewer@example.test", browserId: "active-binding",
  })) });
  const showNotification = vi.fn(async () => {});
  const browser = { showNotification };
  await expect(showBatteryPush(browser, { browserId: "active-binding", kind: "ec-high" })).resolves.toBe(true);
  await expect(showBatteryPush(browser, { browserId: "active-binding", kind: "vwc-low-recovered" })).resolves.toBe(true);
  expect(showNotification).toHaveBeenNthCalledWith(1, "Soil Sensor Monitor",
    expect.objectContaining({ body: expect.stringContaining("Bulk EC が上限を上回った") }));
  expect(showNotification).toHaveBeenNthCalledWith(2, "Soil Sensor Monitor",
    expect.objectContaining({ body: expect.stringContaining("VWC が下限以上に戻りました") }));
  await expect(showBatteryPush(browser, { browserId: "active-binding", kind: "temperature-low" })).resolves.toBe(true);
  expect(showNotification).toHaveBeenNthCalledWith(3, "Soil Sensor Monitor",
    expect.objectContaining({ body: expect.stringContaining("土壌温度が下限を下回った") }));
});
