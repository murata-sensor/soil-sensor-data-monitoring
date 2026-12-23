import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import Dashboard from "../components/Dashboard";
import * as api from "../api/sheets";
import * as auth from "../auth/google";
import * as browserPush from "../batteryPush";
import * as pushState from "../batteryPushState";
import { useApp } from "../store";
import { DEFAULT_THEME, type CropSeasonSettings, type SourceRow } from "../types";
import type { NormalizedRow } from "../adapters";
import { format } from "date-fns";

vi.mock("react-chartjs-2", () => ({ Line: () => null }));
const gridWidth = vi.hoisted(() => ({ value: 1200 }));
vi.mock("react-grid-layout", () => ({
  ResponsiveGridLayout: ({ children, layouts, rowHeight }: {
    children: ReactNode;
    layouts?: Record<string, { i: string; x: number; y: number; w: number; h: number }[]>;
    rowHeight?: number;
  }) => (
    <div data-testid="responsive-grid" data-layouts={JSON.stringify(layouts)} data-row-height={rowHeight}>
      {children}
    </div>
  ),
  useContainerWidth: () => ({ width: gridWidth.value, containerRef: null }),
}));

const email = "viewer@example.test";
const sources: SourceRow[] = ["first", "second", "denied"].map((id) => ({
  sourceId: `synthetic-${id}`, displayName: `Synthetic ${id}`,
  spreadsheetId: `synthetic-${id}-book`, sheetName: "measurements", headerRow: 1,
  siteId: "synthetic-site", tz: "Asia/Tokyo", accessMode: "direct", enabled: true,
}));

const measurementFields = ["ts", "deviceId", "vwc_pct", "vwc_rock_pct", "vwc_coco_pct", "ec_bulk_dsm",
  "ec_pore_dsm", "temperature_c", "battery_v"] as const;

function measurements(source: SourceRow, rows: NormalizedRow[] = []) {
  return { source, fields: [...measurementFields], sheetName: source.sheetName, sheetNames: [source.sheetName], rows };
}

function fixture(multipleTabs = false, noAllowedSources = false) {
  vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.test/proxy");
  localStorage.setItem(`soil-sensor-settings-${email}`, JSON.stringify({ dateRange: { type: "all" } }));
  useApp.getState().setSelectedSource(null);
  const list = sources.map((source) => ({ ...source }));
  const registry: api.RegistryData = {
    sources: list, users: [{ email, role: "viewer", enabled: true }],
    acl: (noAllowedSources ? [] : list.slice(0, 2))
      .map((source) => ({ email, sourceId: source.sourceId, permission: "read" })),
    theme: DEFAULT_THEME, layouts: [],
  };
  const loadRegistry = vi.spyOn(api, "loadAllRegistry").mockResolvedValue(registry);
  const data = vi.spyOn(api, "loadDataSource").mockImplementation(async (source, _token, preferredSheetName) => {
    const result = measurements(source);
    if (!multipleTabs || source.sourceId !== list[0].sourceId) return result;
    const sheetNames = [source.sheetName, "history"];
    return { ...result, sheetNames, sheetName: preferredSheetName === "history" ? preferredSheetName : source.sheetName };
  });
  const events = vi.spyOn(api, "loadSourceEvents").mockResolvedValue({ events: [], replacements: [] });
  useApp.getState().setUser({ email, idToken: "synthetic-token" });
  return { registry, loadRegistry, data, events, view: () => render(<Dashboard />) };
}

function setCropSeasonSettings(sourceId: string, cropSeasonSettings: CropSeasonSettings) {
  localStorage.setItem(`soil-sensor-settings-${email}`, JSON.stringify({
    dateRange: { type: "all" },
    cropSeasonsBySource: { [sourceId]: cropSeasonSettings },
  }));
}

async function settled() {
  await waitFor(() => expect(api.loadDataSource).toHaveBeenCalled());
  await act(async () => {});
}

afterEach(() => {
  gridWidth.value = 1200;
  cleanup();
  useApp.getState().setUser(null);
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("dashboard loading without redundant source reads", () => {
  it("shows source selection when multiple sources are allowed and collapses mobile controls", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const { view } = fixture();
    const screen = view();
    await settled();

    expect(screen.getByRole("combobox", { name: "データソース：" })).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /^表示条件・操作/ });
    expect(toggle).toHaveAccessibleName(/全期間/);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("combobox", { name: "表示期間：" })).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("combobox", { name: "表示期間：" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ログアウト" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(`soil-sensor-settings-${email}`)!))
      .toEqual({ dateRange: { type: "all" } });
  });

  it("hides source selection and automatically uses the only allowed source", async () => {
    const { view, registry, data } = fixture();
    registry.acl = [{
      email,
      sourceId: registry.sources[0].sourceId,
      permission: "read",
    }];
    const screen = view();
    await settled();

    expect(screen.queryByRole("combobox", { name: "データソース：" })).not.toBeInTheDocument();
    expect(useApp.getState().selectedSourceId).toBe(registry.sources[0].sourceId);
    expect(data.mock.calls[0][0].sourceId).toBe(registry.sources[0].sourceId);
  });

  it("summarizes the active mobile substrate, date range, and sensor filter", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const { view, registry, data } = fixture();
    const savedSettings = {
      dateRange: { type: "last7d" },
      substrateTypes: { [registry.sources[0].sourceId]: "cocopeat" },
    };
    localStorage.setItem(`soil-sensor-settings-${email}`, JSON.stringify(savedSettings));
    const timestamp = new Date().toISOString();
    data.mockImplementation(async (source) => ({
      ...measurements(source),
      rows: [
        { deviceId: "device-a", ts: timestamp, vwc_pct: 12 },
        { deviceId: "device-b", ts: timestamp, vwc_pct: 14 },
      ],
    }));

    const screen = view();
    await settled();
    const toggle = screen.getByRole("button", { name: /^表示条件・操作/ });
    expect(toggle).toHaveAccessibleName(/ココピート.*7日間.*全センサー/);

    fireEvent.click(toggle);
    fireEvent.change(screen.getByRole("combobox", { name: "センサー：" }), {
      target: { value: "id:device-b" },
    });
    fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName(/ココピート.*7日間.*device-b/);
    expect(JSON.parse(localStorage.getItem(`soil-sensor-settings-${email}`)!)).toEqual(savedSettings);
  });

  it("starts in view mode and only exposes editing controls after an explicit switch", async () => {
    const { view } = fixture();
    const screen = view();
    await settled();

    expect(screen.getByRole("link", { name: "利用者マニュアル (PDF)" })
      .getAttribute("href")).toMatch(/docs\/user_guide\.pdf$/);
    expect(screen.container.firstElementChild).toHaveClass("view-mode");
    expect(screen.getByRole("button", { name: "編集モード" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "表示設定" }));
    const settings = screen.getByRole("dialog", { name: "ダッシュボード設定" });
    expect(settings).toBeInTheDocument();
    fireEvent.keyDown(settings, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "ダッシュボード設定" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "編集モード" }));
    expect(screen.container.firstElementChild).not.toHaveClass("view-mode");
    expect(screen.getByRole("button", { name: "表示モード" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "表示設定" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "表示モード" }));
    expect(screen.getByRole("button", { name: "編集モード" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "表示設定" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(`soil-sensor-settings-${email}`)!))
      .toEqual({ dateRange: { type: "all" } });
  });

  it("shows deployment guidance instead of requesting notification settings from an older proxy", async () => {
    const { view } = fixture();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const screen = view();
    await settled();

    fireEvent.click(screen.getByRole("button", { name: "通知設定" }));
    const panel = within(screen.getByRole("region", { name: /^バッテリー通知設定/ }));
    expect(panel.getByRole("status")).toHaveTextContent("接続先の閲覧 Proxy はバッテリー通知に対応していません");
    expect(panel.queryByRole("button", { name: "再試行" })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("defaults to all source devices and can register this browser separately from the shared warning", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const { view, registry } = fixture();
    registry.batteryMonitoring = true;
    vi.spyOn(auth, "getValidIdToken").mockResolvedValue("refreshed-token");
    vi.spyOn(browserPush, "watchBatteryPush").mockResolvedValue(() => {});
    vi.spyOn(browserPush, "canUseBatteryPush").mockReturnValue(true);
    vi.spyOn(browserPush, "unsubscribeBatteryBrowser").mockResolvedValue();
    vi.spyOn(pushState, "saveBatteryPushBinding").mockResolvedValue();
    vi.spyOn(pushState, "clearBatteryPushBinding").mockResolvedValue(true);
    vi.stubGlobal("Notification", { permission: "granted" });
    const requestRegistration = vi.spyOn(browserPush, "requestBatteryPushRegistration")
      .mockRejectedValueOnce(new Error("端末またはブラウザーの設定で通知を許可してください。"))
      .mockResolvedValue("synthetic-installation");
    const requests: Record<string, unknown>[] = [];
    const reading = { deviceId: "logger-01", value: 4.83, measuredAt: "2026-01-02T00:00:00Z" };
    const otherReading = { ...reading, deviceId: "logger-02" };
    const individualRule = { unit: "V", threshold: 4.5, lastSentAt: null, failed: false };
    let threshold: number | null = null;
    let override: typeof individualRule | null = individualRule;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options: RequestInit) => {
      const request = JSON.parse(String(options.body));
      requests.push(request);
      switch (request.action) {
        case "batteryNotifications":
          return new Response(JSON.stringify({
            ok: true, unit: "V", suggestedThreshold: null, pushAvailable: true,
            defaultRule: threshold === null ? null : { unit: "V", threshold },
            devices: [{ ...reading, subscription: null }, { ...otherReading, subscription: override }],
          }));
        case "batteryWarnings":
          return new Response(JSON.stringify({
            ok: true,
            warnings: [reading, otherReading].flatMap((device) => {
              const limit = device === otherReading ? override?.threshold ?? threshold : threshold;
              return limit !== null && device.value < limit ? [{ ...device, unit: "V", threshold: limit }] : [];
            }),
          }));
        case "saveBatteryNotification":
          if (request.deviceId === otherReading.deviceId && request.threshold === null) {
            override = null;
            return new Response(JSON.stringify({ ok: true, subscription: null }));
          }
          if (request.deviceId !== null) throw new Error("Unexpected notification target");
          threshold = Number(request.threshold);
          return new Response(JSON.stringify({
            ok: true, subscription: { unit: "V", threshold, lastSentAt: null, failed: false },
          }));
        case "registerBatteryPush":
          return new Response(JSON.stringify({ ok: true, enabled: true }));
        case "unregisterBatteryPush":
          return new Response(JSON.stringify({ ok: true, enabled: false }));
        case "testBatteryPush":
          return new Response(JSON.stringify({ ok: true, sent: true }));
        default:
          throw new Error("Unexpected notification request");
      }
    }));

    const screen = view();
    await settled();
    expect(screen.queryByRole("button", { name: "表示モード" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^表示条件・操作/ })).toHaveAttribute("aria-expanded", "false");
    const notifications = screen.getByRole("button", { name: "通知設定" });
    fireEvent.click(notifications);
    const panel = within(screen.getByRole("region", { name: /^バッテリー通知設定/ }));
    expect(await panel.findByRole("option", { name: "logger-01" })).toBeInTheDocument();
    const target = panel.getByRole("combobox", { name: "対象機器" });
    expect(target).toHaveDisplayValue("このデータソースの全機器");
    fireEvent.change(panel.getByRole("spinbutton", { name: "通知しきい値 (V)" }), { target: { value: "5" } });
    fireEvent.click(panel.getByRole("button", { name: "共通のしきい値を保存" }));
    expect(await panel.findByText("共通のしきい値を保存しました。")).toBeInTheDocument();
    const warning = await screen.findByRole("region", { name: "バッテリー警告" });
    expect(warning).toHaveTextContent(/logger-01.*4\.83 V.*しきい値 5 V/);
    expect(warning).not.toHaveTextContent("logger-02");
    expect(requestRegistration).not.toHaveBeenCalled();
    expect(requests.find(({ action }) => action === "saveBatteryNotification")).toEqual({
      action: "saveBatteryNotification", deviceId: null, threshold: 5, unit: "V",
      sourceId: registry.sources[0].sourceId, idToken: "refreshed-token",
    });
    fireEvent.change(target, { target: { value: "logger-02" } });
    expect(panel.getByText("警告条件：個別設定を使用中")).toBeInTheDocument();
    expect(panel.getByRole("spinbutton", { name: "通知しきい値 (V)" })).toHaveValue(4.5);
    fireEvent.click(panel.getByRole("button", { name: "共通設定に戻す" }));
    expect(await panel.findByText("警告条件：共通設定を使用中")).toBeInTheDocument();
    expect(panel.getByRole("spinbutton", { name: "通知しきい値 (V)" })).toHaveValue(5);
    await waitFor(() => expect(warning).toHaveTextContent(/logger-02.*しきい値 5 V/));
    const enable = panel.getByRole("button", { name: "この端末にプッシュ通知を送る" });
    fireEvent.click(enable);
    expect(await panel.findByText("端末またはブラウザーの設定で通知を許可してください。")).toBeInTheDocument();
    expect(requests.find(({ action }) => action === "registerBatteryPush")).toBeUndefined();
    fireEvent.click(enable);
    expect(await panel.findByText("この端末の Web プッシュ通知を有効にしました。")).toBeInTheDocument();
    const registration = requests.find(({ action }) => action === "registerBatteryPush");
    expect(registration).toEqual({
      action: "registerBatteryPush", installationId: "synthetic-installation", browserId: expect.any(String),
      sourceId: registry.sources[0].sourceId, idToken: "refreshed-token",
    });
    fireEvent.click(panel.getByRole("button", { name: "テスト通知を送る" }));
    expect(await panel.findByText(/テスト通知を送信しました/)).toBeInTheDocument();
    expect(requests.find(({ action }) => action === "testBatteryPush")).toEqual({
      action: "testBatteryPush", browserId: registration?.browserId,
      sourceId: registry.sources[0].sourceId, idToken: "refreshed-token",
    });
    fireEvent.click(panel.getByRole("button", { name: "この端末の通知を停止" }));
    expect(await panel.findByText(/この端末の通知を停止しました/)).toBeInTheDocument();
    expect(warning).toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "閉じる" }));
    expect(notifications).toHaveFocus();
    fireEvent.click(notifications);
    expect(await screen.findAllByRole("region", { name: /^バッテリー通知設定/ })).toHaveLength(1);
    expect(screen.getAllByRole("region", { name: "バッテリー警告" })).toHaveLength(1);
  });

  it("offers a voltage threshold without carrying over the saved percentage for a device", async () => {
    const { view, registry } = fixture();
    registry.batteryMonitoring = true;
    vi.spyOn(auth, "getValidIdToken").mockResolvedValue("refreshed-token");
    const saves: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options: RequestInit) => {
      const request = JSON.parse(String(options.body));
      switch (request.action) {
        case "batteryNotifications":
          return Response.json({
            ok: true, unit: "V", suggestedThreshold: null, defaultRule: null, pushAvailable: false,
            batteryOptions: [{ unit: "V", suggestedThreshold: null }, { unit: "%", suggestedThreshold: 20 }],
            devices: [{
              deviceId: "logger-01", value: 4.2, measuredAt: "2026-01-02T00:00:00Z",
              batteryValues: { V: 4.2, "%": 18 },
              subscription: { unit: "%", threshold: 20, lastSentAt: null, failed: false },
            }],
          });
        case "batteryWarnings":
          return Response.json({ ok: true, warnings: [] });
        case "saveBatteryNotification":
          saves.push(request);
          return Response.json({
            ok: true, subscription: { unit: request.unit, threshold: request.threshold, lastSentAt: null, failed: false },
          });
        default:
          throw new Error("Unexpected notification request");
      }
    }));

    const screen = view();
    await settled();
    fireEvent.click(screen.getByRole("button", { name: "通知設定" }));
    const panel = within(screen.getByRole("region", { name: /^バッテリー通知設定/ }));
    const metric = await panel.findByRole("combobox", { name: "バッテリーの測定項目" });
    expect(metric).toHaveValue("V");
    expect(panel.getByRole("spinbutton", { name: "通知しきい値 (V)" })).toHaveValue(null);

    fireEvent.change(panel.getByRole("combobox", { name: "対象機器" }), { target: { value: "logger-01" } });
    expect(metric).toHaveValue("%");
    expect(panel.getByRole("spinbutton", { name: "通知しきい値 (%)" })).toHaveValue(20);
    expect(panel.getByText(/^最新の電池残量/)).toHaveTextContent("18 %");

    fireEvent.change(metric, { target: { value: "V" } });
    const threshold = panel.getByRole("spinbutton", { name: "通知しきい値 (V)" });
    expect(threshold).toHaveValue(null);
    expect(panel.getByText(/^最新の電池電圧/)).toHaveTextContent("4.2 V");
    fireEvent.change(threshold, { target: { value: "4.5" } });
    fireEvent.click(panel.getByRole("button", { name: "しきい値を保存" }));
    expect(await panel.findByText("しきい値を保存しました。")).toBeInTheDocument();
    expect(saves).toEqual([expect.objectContaining({ deviceId: "logger-01", unit: "V", threshold: 4.5 })]);
  });

  it("saves a Bulk EC upper bound and shows the matching soil warning", async () => {
    const { view, registry } = fixture();
    registry.batteryMonitoring = true;
    vi.spyOn(auth, "getValidIdToken").mockResolvedValue("refreshed-token");
    vi.spyOn(browserPush, "watchBatteryPush").mockResolvedValue(() => {});
    const requests: Record<string, unknown>[] = [];
    const reading = { deviceId: "soil-01", value: 2.4, measuredAt: "2026-01-02T00:00:00Z" };
    const conditions = ["vwc-low", "vwc-high", "ec-low", "ec-high", "temperature-low"];
    let threshold: number | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options: RequestInit) => {
      const request = JSON.parse(String(options.body));
      requests.push(request);
      switch (request.action) {
        case "batteryNotifications":
          return Response.json({
            ok: true, conditions, unit: request.condition === "ec-high" ? "dS/m"
              : request.condition === "temperature-low" ? "°C" : "V",
            suggestedThreshold: null, pushAvailable: false, defaultRule: null,
            devices: [{ ...reading, subscription: null }],
          });
        case "batteryWarnings":
          return Response.json({ ok: true, warnings: threshold === null ? []
            : [{ ...reading, condition: "ec-high", unit: "dS/m", threshold }] });
        case "saveBatteryNotification":
          threshold = Number(request.threshold);
          return Response.json({ ok: true, subscription: { unit: "dS/m", threshold, lastSentAt: null, failed: false } });
        default:
          throw new Error("Unexpected notification request");
      }
    }));

    const screen = view();
    await settled();
    fireEvent.click(screen.getByRole("button", { name: "通知設定" }));
    const panel = within(await screen.findByRole("region", { name: /^測定値の通知設定/ }));
    fireEvent.change(panel.getByRole("combobox", { name: "通知条件" }), { target: { value: "ec-high" } });
    fireEvent.change(await panel.findByRole("spinbutton", { name: "通知しきい値 (dS/m)" }), { target: { value: "2" } });
    fireEvent.click(panel.getByRole("button", { name: "共通のしきい値を保存" }));
    expect(await screen.findByRole("region", { name: "測定値の警告" }))
      .toHaveTextContent(/soil-01.*Bulk EC 2\.4 dS\/m.*上限 2 dS\/m/);
    expect(requests.find(({ action }) => action === "saveBatteryNotification")).toMatchObject({
      condition: "ec-high", deviceId: null, threshold: 2, unit: "dS/m",
    });
    fireEvent.change(panel.getByRole("combobox", { name: "通知条件" }), { target: { value: "temperature-low" } });
    expect(await panel.findByRole("spinbutton", { name: "通知しきい値 (°C)" })).toBeInTheDocument();
  });

  it("explains synchronized chart times and missing measurement intervals", async () => {
    const { view, data } = fixture();
    data.mockImplementation(async (source) => ({
      ...measurements(source),
      rows: [{ deviceId: "device-a", ts: new Date().toISOString(), vwc_pct: 12 }],
    }));

    const screen = view();
    await settled();

    expect(screen.getByText(/タップすると全グラフの時刻をそろえ、各グラフに近い測定値を表示します。線の切れ目は3時間を超える記録間隔です/))
      .toBeInTheDocument();
  });

  it("shows latest times from loaded data even outside the selected period", async () => {
    const { view, data } = fixture();
    localStorage.setItem(`soil-sensor-settings-${email}`, JSON.stringify({ dateRange: { type: "last7d" } }));
    data.mockImplementation(async (source) => ({
      ...measurements(source), rows: [{ deviceId: "device-a", ts: "2020-01-02T03:04:05Z", vwc_pct: 12 }],
    }));
    const screen = view();
    await settled();
    expect(screen.getByRole("heading", { name: "表示期間に測定データがありません" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "データの更新状況" })
      .querySelector("time")).toHaveAttribute("datetime", "2020-01-02T03:04:05.000Z");
    const info = screen.getByText("測定項目・記録表");
    expect(info).toHaveClass("min-h-11");
    expect(info.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(info);
    expect(info.closest("details")).toHaveAttribute("open");
    const help = screen.getByText("測定項目の説明");
    expect(help).toHaveClass("min-h-11");
    expect(help.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(help);
    expect(help.closest("details")).toHaveAttribute("open");
    expect(screen.getByText(/培地全体の体積に対する水の体積の割合/)).toBeVisible();
    expect(screen.getByText(/測定・推定方法はセンサーによって異なります/)).toBeVisible();
  });

  it("uses compact breakpoint layouts for the default stack without changing saved preferences", async () => {
    const { view } = fixture();
    const screen = view();
    await settled();

    const layouts = JSON.parse(screen.getByTestId("responsive-grid").getAttribute("data-layouts")!);
    expect(layouts.sm.map(({ x, y, w }: { x: number; y: number; w: number }) => ({ x, y, w }))).toEqual([
      { x: 0, y: 0, w: 4 },
      { x: 0, y: 4, w: 4 },
      { x: 0, y: 8, w: 4 },
      { x: 0, y: 12, w: 4 },
      { x: 0, y: 16, w: 4 },
    ]);
    expect(layouts.lg.map(({ x, y, w }: { x: number; y: number; w: number }) => ({ x, y, w }))).toEqual([
      { x: 0, y: 0, w: 6 },
      { x: 6, y: 0, w: 6 },
      { x: 0, y: 4, w: 6 },
      { x: 6, y: 4, w: 6 },
      { x: 0, y: 8, w: 6 },
    ]);
    expect(screen.getByRole("link", { name: "ページ上部へ戻る" })).toHaveClass("min-h-11");
    expect(JSON.parse(localStorage.getItem(`soil-sensor-settings-${email}`)!)).not.toHaveProperty("layoutsBySource");
  });

  it("bases grid row height on the measured container width", async () => {
    vi.stubGlobal("innerWidth", 1200);
    gridWidth.value = 390;
    const { view } = fixture();
    const screen = view();
    await settled();

    expect(screen.getByTestId("responsive-grid")).toHaveAttribute("data-row-height", "52");
  });

  it("explains when the selected date range contains no measurements", async () => {
    const { view } = fixture();
    const screen = view();
    await settled();
    expect(screen.getByRole("heading", { name: "表示期間に測定データがありません" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "全期間を表示" })).not.toBeInTheDocument();
  });

  it("offers a one-tap jump to all loaded data when a selected period is empty", async () => {
    const { view, data } = fixture();
    localStorage.setItem(`soil-sensor-settings-${email}`, JSON.stringify({ dateRange: { type: "last7d" } }));
    data.mockImplementation(async (source) => ({
      ...measurements(source), rows: [{ deviceId: "device-a", ts: "2020-01-02T03:04:05Z", vwc_pct: 12 }],
    }));
    const screen = view();
    await settled();
    const range = screen.getByRole("combobox", { name: "表示期間：" });
    expect(range).toHaveValue("last7d");
    fireEvent.click(screen.getByRole("button", { name: "全期間を表示" }));
    await waitFor(() => expect(range).toHaveValue("all"));
    expect(screen.queryByRole("heading", { name: "表示期間に測定データがありません" })).not.toBeInTheDocument();
  });

  it("jumps directly to the latest recorded day", async () => {
    const { view, data } = fixture();
    localStorage.setItem(`soil-sensor-settings-${email}`, JSON.stringify({ dateRange: { type: "last7d" } }));
    const timestamp = Date.parse("2020-01-02T03:04:05Z");
    data.mockImplementation(async (source) => ({
      ...measurements(source), rows: [{ deviceId: "device-a", ts: new Date(timestamp).toISOString(), vwc_pct: 12 }],
    }));
    const screen = view();
    await settled();

    fireEvent.change(screen.getByRole("combobox", { name: "表示期間：" }), { target: { value: "latestRecord" } });
    expect(screen.getByRole("combobox", { name: "表示期間：" })).toHaveValue("custom");
    const localDay = format(new Date(timestamp), "yyyy-MM-dd");
    expect(screen.getByLabelText("期間開始日")).toHaveValue(localDay);
    expect(screen.getByLabelText("期間終了日")).toHaveValue(localDay);
    expect(screen.queryByRole("heading", { name: "表示期間に測定データがありません" })).not.toBeInTheDocument();
  });

  it("offers direct year shortcuts for years with loaded data", async () => {
    const { view, data } = fixture();
    data.mockImplementation(async (source) => ({
      ...measurements(source),
      rows: [
        { deviceId: "device-a", ts: "2020-01-02T03:04:05Z", vwc_pct: 12 },
        { deviceId: "device-a", ts: "2021-01-02T03:04:05Z", vwc_pct: 14 },
      ],
    }));
    const screen = view();
    await settled();

    const range = screen.getByRole("combobox", { name: "表示期間：" });
    expect(screen.getByRole("option", { name: "2020年" })).toBeInTheDocument();
    fireEvent.change(range, { target: { value: "year:2020" } });
    expect(screen.getByLabelText("期間開始日")).toHaveValue("2020-01-01");
    expect(screen.getByLabelText("期間終了日")).toHaveValue("2020-12-31");
  });

  it("shares the selected sensor between the dashboard and measurement table", async () => {
    const { view, data } = fixture();
    data.mockImplementation(async (source) => ({
      ...measurements(source),
      rows: [
        { deviceId: "device-a", ts: "2020-01-02T03:04:05Z", vwc_pct: 12 },
        { deviceId: "device-b", ts: "2020-01-02T03:04:05Z", vwc_pct: 42 },
      ],
    }));
    const screen = view();
    await settled();
    expect(screen.queryByRole("combobox", { name: "作期：" })).not.toBeInTheDocument();

    const dashboardFilter = screen.getByRole("combobox", { name: "センサー：" });
    fireEvent.change(dashboardFilter, { target: { value: "id:device-b" } });
    const info = screen.getByText("測定項目・記録表");
    fireEvent.click(info);
    const tableToggle = screen.getByText("測定値を表で確認");
    expect(tableToggle).toHaveClass("min-h-11");
    fireEvent.click(tableToggle);
    expect(await screen.findByRole("combobox", { name: "装置：" })).toHaveValue("id:device-b");
    const cards = screen.getByTestId("measurement-cards");
    expect(cards).toHaveTextContent("42");
    expect(within(cards).queryByText("12", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "画面内リンク" })).not.toBeInTheDocument();
  });

  it("filters any source with auto crop seasons by estimated season", async () => {
    const { view, registry, data } = fixture();
    registry.sources[0] = {
      ...registry.sources[0],
      displayName: "Synthetic cucumber",
    };
    setCropSeasonSettings(registry.sources[0].sourceId, { mode: "auto", gapDays: 14, seasons: [] });
    data.mockImplementation(async (source) => ({
      ...measurements(source),
      rows: [
        { deviceId: "sensor-a", ts: "2026-03-01T00:00:00+09:00", vwc_pct: 12 },
        { deviceId: "sensor-a", ts: "2026-03-02T00:00:00+09:00", vwc_pct: 14 },
        { deviceId: "sensor-a", ts: "2026-09-01T00:00:00+09:00", vwc_pct: 42 },
      ],
    }));

    const screen = view();
    await settled();
    const cropFilter = screen.getByRole("combobox", { name: "作期：" });
    expect(cropFilter).toHaveValue("all");
    const latestSeason = within(cropFilter).getAllByRole("option")[1].getAttribute("value");
    expect(screen.getByRole("option", { name: /2026年 作2/ })).toHaveTextContent("推定");
    expect(cropFilter).toHaveAttribute("title", expect.stringContaining("14日"));

    fireEvent.change(cropFilter, { target: { value: latestSeason } });
    expect(screen.getByRole("combobox", { name: "表示期間：" })).toHaveValue("all");

    fireEvent.click(screen.getByText("測定項目・記録表"));
    fireEvent.click(screen.getByText("測定値を表で確認"));
    const cards = await screen.findByTestId("measurement-cards");
    expect(cards).toHaveTextContent("42");
    expect(within(cards).queryByText("12", { exact: true })).not.toBeInTheDocument();
    expect(within(cards).queryByText("14", { exact: true })).not.toBeInTheDocument();
  });

  it("filters manually named seasons on a different configured source", async () => {
    const { view, registry, data } = fixture();
    data.mockImplementation(async (source) => ({
      ...measurements(source),
      rows: [
        { deviceId: "sensor-a", ts: "2026-03-01T00:00:00+09:00", vwc_pct: 12 },
        { deviceId: "sensor-a", ts: "2026-09-01T00:00:00+09:00", vwc_pct: 42 },
      ],
    }));

    const screen = view();
    await settled();
    expect(screen.queryByRole("combobox", { name: "作期：" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "作期設定" }));
    fireEvent.change(screen.getByRole("combobox", { name: "作期の分け方" }), {
      target: { value: "manual" },
    });
    fireEvent.click(screen.getByRole("button", { name: "作期設定を保存" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("作期名と有効な開始日・終了日");
    fireEvent.change(screen.getByRole("textbox", { name: "作期名 1" }), {
      target: { value: "春作" },
    });
    fireEvent.change(screen.getByLabelText("作期1の開始日"), {
      target: { value: "2026-03-01" },
    });
    fireEvent.change(screen.getByLabelText("作期1の終了日"), {
      target: { value: "2026-07-31" },
    });
    fireEvent.click(screen.getByRole("button", { name: "作期を追加" }));
    fireEvent.change(screen.getByRole("textbox", { name: "作期名 2" }), {
      target: { value: "秋作" },
    });
    fireEvent.change(screen.getByLabelText("作期2の開始日"), {
      target: { value: "2026-08-01" },
    });
    fireEvent.change(screen.getByLabelText("作期2の終了日"), {
      target: { value: "2026-12-31" },
    });
    fireEvent.click(screen.getByRole("button", { name: "作期設定を保存" }));
    const cropFilter = screen.getByRole("combobox", { name: "作期：" });
    expect(screen.getByRole("option", { name: /春作/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /秋作/ })).toBeInTheDocument();
    fireEvent.change(cropFilter, { target: { value: "manual:2026-08-01:2026-12-31" } });
    expect(JSON.parse(localStorage.getItem(`soil-sensor-settings-${email}`)!)
      .cropSeasonsBySource[registry.sources[0].sourceId]).toMatchObject({
      mode: "manual", seasons: [{ name: "春作" }, { name: "秋作" }],
    });

    fireEvent.click(screen.getByText("測定項目・記録表"));
    fireEvent.click(screen.getByText("測定値を表で確認"));
    const cards = await screen.findByTestId("measurement-cards");
    expect(cards).toHaveTextContent("42");
    expect(within(cards).queryByText("12", { exact: true })).not.toBeInTheDocument();
  });

  it("finishes loading and explains when no data sources are available", async () => {
    const { view } = fixture(false, true);
    const screen = view();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "利用できるデータソースがありません" })).toBeInTheDocument();
    });
    expect(screen.container.querySelector('[aria-busy="true"]')).not.toBeInTheDocument();
  });

  it("loads only the selected source after the proxy has authorized the registry", async () => {
    const { view, loadRegistry, data, events } = fixture();
    const screen = view();
    await settled();
    expect({ registry: loadRegistry.mock.calls.length,
      data: data.mock.calls.length, events: events.mock.calls.length })
      .toEqual({ registry: 1, data: 1, events: 1 });
    expect(data.mock.calls[0][0].sourceId).toBe(sources[0].sourceId);
    expect(screen.getByRole("option", { name: "Synthetic first" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Synthetic denied" })).not.toBeInTheDocument();
  });

  it("switches sources without reloading the registry or probing all sources", async () => {
    const { view, loadRegistry, data, events } = fixture();
    const screen = view();
    await settled();
    vi.clearAllMocks();
    fireEvent.change(screen.getByRole("option", { name: "Synthetic first" }).closest("select")!,
      { target: { value: sources[1].sourceId } });
    await settled();
    expect({ registry: loadRegistry.mock.calls.length,
      data: data.mock.calls.length, events: events.mock.calls.length })
      .toEqual({ registry: 0, data: 1, events: 1 });
    expect(data.mock.calls[0][0].sourceId).toBe(sources[1].sourceId);
  });

  it("switches an allowed history tab without reloading the registry or other sources", async () => {
    const { view, loadRegistry, data } = fixture(true);
    const screen = view();
    await settled();
    await waitFor(() => expect(screen.getByRole("option", { name: "history" })).toBeInTheDocument());
    vi.clearAllMocks();
    const tabs = screen.getByRole("combobox", { name: "シート：" });
    fireEvent.change(tabs, { target: { value: "history" } });
    await settled();
    expect(loadRegistry).not.toHaveBeenCalled();
    expect(data).toHaveBeenCalledTimes(1);
    expect(data.mock.calls[0][2]).toBe("history");
    expect(tabs).toHaveValue("history");
  });

  it("can switch away from a saved tab whose headers no longer match", async () => {
    const { view, data } = fixture(true);
    localStorage.setItem(`soil-sensor-settings-${email}`, JSON.stringify({
      dateRange: { type: "all" }, ftpSheetName: "history",
    }));
    data.mockResolvedValueOnce({
      source: sources[0], sheetName: "history", sheetNames: ["measurements", "history"],
      error: "測定時刻の列が見つかりません。",
    });
    const screen = view();
    expect(await screen.findByRole("alert")).toHaveTextContent("測定時刻の列が見つかりません");
    const tabs = screen.getByRole("combobox", { name: "シート：" });
    expect(tabs).toHaveValue("history");
    fireEvent.change(tabs, { target: { value: "measurements" } });
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(data.mock.calls.map((call) => call[2])).toEqual(["history", "measurements"]);
  });

  it("preserves the latest source selection while the registry request is pending", async () => {
    const { view, loadRegistry, registry, data } = fixture();
    let complete: (value: api.RegistryData) => void = () => {};
    loadRegistry.mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    view();
    act(() => { useApp.getState().setSelectedSource(sources[1].sourceId); });
    await act(async () => { complete(registry); });
    await settled();
    expect(loadRegistry).toHaveBeenCalledTimes(1);
    expect(useApp.getState().selectedSourceId).toBe(sources[1].sourceId);
    expect(data.mock.calls[0][0].sourceId).toBe(sources[1].sourceId);
  });
});
