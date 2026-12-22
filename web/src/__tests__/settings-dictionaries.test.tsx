import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import Dashboard from "../components/Dashboard";
import { CustomLayoutDashboard as CustomLayoutDashboardRenderer } from "../components/CustomLayoutDashboard";
import { ChartSelectionProvider } from "../components/ChartSelectionContext";
import * as api from "../api/sheets";
import { useApp } from "../store";
import { DEFAULT_THEME, type SourceRow, type ThemePanel } from "../types";
import type { ChartPanelConfig, LayoutConfig } from "../layoutConfig";
import type { NormalizedRow } from "../adapters";
import { NUMERIC_FIELDS } from "../adapters/normalized";

interface ChartProps {
  data: { datasets: { label: string; borderColor: string; backgroundColor: string }[] };
  options?: { plugins?: { legend?: { labels?: {
    boxWidth?: number;
    padding?: number;
    font?: { size?: number };
    generateLabels?: unknown;
  } } } };
}
const { chart, containerWidth } = vi.hoisted(() => ({
  chart: vi.fn((_props: ChartProps) => null),
  containerWidth: { value: 1200 },
}));
vi.mock("react-chartjs-2", () => ({ Line: chart }));
vi.mock("react-grid-layout", () => ({
  ResponsiveGridLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useContainerWidth: () => ({ width: containerWidth.value, containerRef: null }),
}));

function CustomLayoutDashboard(props: ComponentProps<typeof CustomLayoutDashboardRenderer>) {
  return (
    <ChartSelectionProvider rows={props.rows}>
      <CustomLayoutDashboardRenderer {...props} />
    </ChartSelectionProvider>
  );
}

const reservedIds = ["toString", "constructor", "__proto__"];
const source: SourceRow = {
  sourceId: "synthetic-source", displayName: "Synthetic measurements",
  spreadsheetId: "synthetic-book", sheetName: "measurements", headerRow: 1,
  siteId: "synthetic-site", tz: "Asia/Tokyo", accessMode: "proxy", enabled: true,
};
const email = "viewer@example.test";
const settingsKey = `soil-sensor-settings-${email}`;
const position = { x: 0, y: 0, w: 6, h: 3 };
const basePanel: ThemePanel = { id: "synthetic-chart", title: "Synthetic chart", metric: "vwc_pct", ...position };

function customChart(panel: Partial<ChartPanelConfig> = {}): LayoutConfig {
  return {
    sourceId: source.sourceId,
    panels: [{ type: "chart", ...basePanel, position, ...panel }],
  };
}

async function dashboard(
  stored: Record<string, unknown> = {},
  panels = [basePanel],
  deviceId = "synthetic-device",
  rows: NormalizedRow[] = [{ ts: "2026-01-01T00:00:00Z", deviceId, vwc_pct: 25, ec_bulk_dsm: 2 }],
) {
  localStorage.setItem(settingsKey, JSON.stringify({
    ...stored, dateRange: { type: "all" }, selectedSourceId: source.sourceId,
  }));
  vi.spyOn(api, "loadAllRegistry").mockResolvedValue({
    sources: [source], users: [{ email, role: "viewer", enabled: true }],
    acl: [{ email, sourceId: source.sourceId, permission: "read" }],
    theme: { ...DEFAULT_THEME, panels }, layouts: [],
  });
  vi.spyOn(api, "loadDataSource").mockResolvedValue({
    source, rows, sheetName: source.sheetName, sheetNames: [source.sheetName],
    fields: ["ts", "deviceId", ...NUMERIC_FIELDS.filter((field) => rows.some((row) => field in row))],
  });
  vi.spyOn(api, "loadSourceEvents").mockResolvedValue({ events: [], replacements: [] });
  useApp.getState().setUser({ email, idToken: "synthetic-token" });
  const view = render(<Dashboard />);
  await waitFor(() => expect(view.getByRole("button", { name: "編集モード" })).toBeInTheDocument());
  fireEvent.click(view.getByRole("button", { name: "編集モード" }));
  await waitFor(() => expect(view.getByRole("heading", { level: 3, name: `⠿ ${panels[0].title}` })).toBeInTheDocument());
  return view;
}

afterEach(() => {
  cleanup();
  useApp.getState().setUser(null);
  localStorage.clear();
  vi.restoreAllMocks();
  chart.mockClear();
  containerWidth.value = 1200;
});

describe("dashboard dictionaries with identifiers matching inherited object keys", () => {
  it("explains an empty custom chart even when other device data exists, and displays zero", () => {
    const layout = customChart({ deviceFilter: ["device-a"] });
    const view = render(<CustomLayoutDashboard layout={layout} rows={[
      { ts: "2026-01-01T00:00:00Z", deviceId: "device-b", vwc_pct: 25 },
      { ts: "2026-01-02T00:00:00Z", deviceId: "device-a", vwc_pct: NaN },
    ]} events={[]} />);
    expect(view.getByText("このグラフのデータがありません")).toBeInTheDocument();
    expect(chart).not.toHaveBeenCalled();

    view.rerender(<CustomLayoutDashboard layout={layout} rows={[
      { ts: "2026-01-03T00:00:00Z", deviceId: "device-a", vwc_pct: 0 },
    ]} events={[]} />);
    expect(view.queryByText("このグラフのデータがありません")).not.toBeInTheDocument();
    expect(chart.mock.calls.at(-1)?.[0].data.datasets).toHaveLength(1);
  });

  it("omits charts for absent columns while rendering available data", async () => {
    const view = await dashboard({ showAirTemperature: true }, [
      basePanel,
      { ...basePanel, id: "battery", title: "Battery", metric: "battery_v" },
      { ...basePanel, id: "weather", title: "Weather", metric: "air_temp_c" },
      { ...basePanel, id: "multiple", title: "Multiple", metrics: ["battery_v", "temperature_c"] },
    ]);
    expect(view.queryByText("このグラフのデータがありません")).not.toBeInTheDocument();
    expect(view.queryByRole("heading", { name: /Battery|Weather|Multiple/ })).not.toBeInTheDocument();
    expect(chart.mock.calls.at(-1)?.[0].data.datasets).toEqual([
      expect.objectContaining({ label: "synthetic-device" }),
    ]);
  });

  it("uses the latest finite gauge value for the selected device", () => {
    const view = render(<CustomLayoutDashboard layout={{
      sourceId: source.sourceId,
      panels: [{ type: "gauge", id: "gauge", title: "Battery", deviceFilter: ["device-a"], position }],
    }} rows={[
      { ts: "2026-01-01T00:00:00Z", deviceId: "device-a", battery_v: 3.2 },
      { ts: "2026-01-02T00:00:00Z", deviceId: "device-a", battery_v: NaN },
      { ts: "2026-01-03T00:00:00Z", deviceId: "device-b", battery_v: 3.5 },
    ]} events={[]} />);
    expect(view.getByText("3.200")).toBeInTheDocument();
  });

  it.each([390, 847, 1100])("stacks custom panels in configuration order at %spx without saving a layout", (width) => {
    containerWidth.value = width;
    const onLayoutChange = vi.fn();
    const view = render(<CustomLayoutDashboard layout={{
      sourceId: source.sourceId,
      panels: [
        { type: "text", id: "label", content: "Device label\nsecond line", position },
        { type: "gauge", id: "gauge", title: "Battery", position },
        { type: "chart", id: "chart", title: "Device chart", metric: "vwc_pct", position },
        { type: "text", id: "next", content: "Next device", position },
      ],
    }} rows={[]} events={[]} onLayoutChange={onLayoutChange} />);
    const content = view.container.querySelector(".flex.flex-col.gap-1")!;
    expect(Array.from(content.children).map((child) => child.textContent)).toEqual([
      expect.stringContaining("Device label"), expect.stringContaining("Battery"),
      expect.stringContaining("Device chart"), expect.stringContaining("Next device"),
    ]);
    expect((content.children[0] as HTMLElement).style.height).toBe("");
    expect((content.children[2] as HTMLElement).style.height).toBe("220px");
    expect(onLayoutChange).not.toHaveBeenCalled();
  });

  it.each(reservedIds)("keeps the original custom text for %s when no override is saved", (id) => {
    const view = render(<CustomLayoutDashboard
      layout={{ sourceId: source.sourceId, panels: [{ type: "text", id, content: "Original text", position }] }}
      rows={[]} events={[]} textOverrides={{}}
    />);
    expect(view.getByText("Original text")).toBeInTheDocument();
  });

  it.each(reservedIds)("keeps the original normal-layout text for %s when no override is saved", async (id) => {
    const view = await dashboard({ userTextPanels: [{ type: "text", id, content: "Original text", position }] });
    expect(view.getByText("Original text")).toBeInTheDocument();
  });

  it.each(reservedIds)("uses a fallback color and the device label for custom-layout device %s", (deviceId) => {
    render(<CustomLayoutDashboard layout={customChart({ groupColors: {}, groupLabels: {} })}
      rows={[{ ts: "2026-01-01T00:00:00Z", deviceId, vwc_pct: 25 }]} events={[]} deviceColors={{}} />);
    expect(chart.mock.calls.at(-1)?.[0].data.datasets).toEqual([
      expect.objectContaining({ label: deviceId, borderColor: "#0000ff", backgroundColor: "#0000ff20" }),
    ]);
  });

  it("uses configured display names in custom chart legends without losing device identifiers", () => {
    render(<CustomLayoutDashboard layout={customChart()}
      rows={[{ ts: "2026-01-01T00:00:00Z", deviceId: "__proto__", vwc_pct: 25 }]} events={[]}
      deviceNames={{ ["__proto__"]: "Greenhouse" }} />);
    expect(chart.mock.calls.at(-1)?.[0].data.datasets[0].label).toBe("Greenhouse (__proto__)");
  });

  it.each(reservedIds)("uses a fallback line color and color control for normal-layout device %s", async (deviceId) => {
    const view = await dashboard({}, [basePanel], deviceId);
    expect(chart.mock.calls.at(-1)?.[0].data.datasets[0]).toMatchObject({
      label: deviceId, borderColor: DEFAULT_THEME.chartColors[0],
    });
    fireEvent.click(view.getByRole("button", { name: "表示設定" }));
    const colorSection = view.getByRole("heading", { name: "デバイス線色" }).closest("section")!;
    expect(colorSection.querySelector('input[type="color"]')).toHaveValue("#0ea5e9");
    expect(within(colorSection).queryByRole("button")).not.toBeInTheDocument();
  });

  it("uses fallback colors for a multi-metric chart with an inherited device key", async () => {
    await dashboard({}, [{ ...basePanel, metrics: ["vwc_pct", "ec_bulk_dsm"] }], "constructor");
    expect(chart.mock.calls.at(-1)?.[0].data.datasets.map((dataset) => dataset.borderColor))
      .toEqual(DEFAULT_THEME.chartColors.slice(0, 2));
  });

  it("compacts large multi-metric legends on mobile", async () => {
    containerWidth.value = 390;
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(390);
    await dashboard({}, [{
      ...basePanel,
      metrics: ["vwc_pct", "vwc_rock_pct", "vwc_coco_pct"],
    }], "device-a", [
      { ts: "2026-01-01T00:00:00Z", deviceId: "device-a", vwc_pct: 25, vwc_rock_pct: 27, vwc_coco_pct: 30 },
      { ts: "2026-01-01T00:00:00Z", deviceId: "device-b", vwc_pct: 21, vwc_rock_pct: 22, vwc_coco_pct: 24 },
    ]);
    const chartProps = chart.mock.calls.at(-1)?.[0];
    expect(chartProps?.data.datasets).toHaveLength(6);
    expect(chartProps?.options?.plugins?.legend?.labels).toMatchObject({
      boxWidth: 18, padding: 6, font: { size: 10 },
    });
    expect(typeof chartProps?.options?.plugins?.legend?.labels?.generateLabels).toBe("function");
  });

  it("copies an actually saved axis setting when an earlier panel has an inherited key", async () => {
    const panels = [{ ...basePanel, id: "toString" }, { ...basePanel, id: "synthetic-second", title: "Second chart" }];
    const view = await dashboard({ panelSettings: { "synthetic-second": { yMin: 12 } } }, panels);
    fireEvent.click(view.getByRole("button", { name: "表示設定" }));
    fireEvent.click(view.getByRole("button", { name: "Y軸" }));
    fireEvent.click(view.getByRole("button", { name: "一括適用" }));
    fireEvent.click(view.getByRole("button", { name: "保存" }));
    expect(JSON.parse(localStorage.getItem(settingsKey)!).panelSettings.toString).toEqual({ yMin: 12 });
  });

  it("persists batch axis settings for a panel named __proto__", async () => {
    const view = await dashboard({}, [{ ...basePanel, id: "__proto__" }]);
    fireEvent.click(view.getByRole("button", { name: "表示設定" }));
    fireEvent.click(view.getByRole("button", { name: "Y軸" }));
    const batch = view.getByRole("heading", { name: "一括Y軸設定（メトリック別）" }).closest("section")!;
    fireEvent.change(within(batch).getAllByRole("spinbutton")[0], { target: { value: "12" } });
    fireEvent.click(view.getByRole("button", { name: "保存" }));
    const saved = JSON.parse(localStorage.getItem(settingsKey)!).panelSettings;
    expect(Object.hasOwn(saved, "__proto__")).toBe(true);
    expect(saved.__proto__).toEqual({ yMin: 12 });
  });

  it("retains explicitly configured values with inherited-key names", () => {
    const layout = customChart({
      groupColors: { ["__proto__"]: "#123456" }, groupLabels: { ["__proto__"]: "Custom label" },
    });
    layout.panels.push({ type: "text", id: "constructor", content: "Original text", position });
    const view = render(<CustomLayoutDashboard
      layout={layout}
      rows={[{ ts: "2026-01-01T00:00:00Z", deviceId: "__proto__", vwc_pct: 25 }]} events={[]}
      textOverrides={{ constructor: "Saved override" }}
    />);
    expect(view.getByText("Saved override")).toBeInTheDocument();
    expect(chart.mock.calls.at(-1)?.[0].data.datasets[0]).toMatchObject({ label: "Custom label", borderColor: "#123456" });
  });
});
