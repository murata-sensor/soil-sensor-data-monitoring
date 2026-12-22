import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import Dashboard from "../components/Dashboard";
import * as api from "../api/sheets";
import { useApp } from "../store";
import { DEFAULT_THEME, type SourceRow } from "../types";

vi.mock("react-chartjs-2", () => ({ Line: () => null }));
vi.mock("react-grid-layout", () => ({
  ResponsiveGridLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useContainerWidth: () => ({ width: 1200, containerRef: null }),
}));

const defaultSource: SourceRow = {
  sourceId: "synthetic-source", displayName: "Synthetic measurements",
  spreadsheetId: "synthetic-book", sheetName: "measurements", headerRow: 1,
  siteId: "synthetic-site", tz: "Asia/Tokyo", accessMode: "proxy", enabled: true,
};

function fixture(stored: Record<string, unknown>, sourceId = defaultSource.sourceId) {
  const source = { ...defaultSource, sourceId };
  const email = "viewer@example.test";
  localStorage.setItem(`soil-sensor-settings-${email}`, JSON.stringify({
    ...stored,
    dateRange: { type: "last24h" },
    bgColor: "#123456",
    selectedSourceId: source.sourceId,
  }));
  vi.spyOn(api, "loadAllRegistry").mockResolvedValue({
    sources: [source], users: [{ email, role: "viewer", enabled: true }],
    acl: [{ email, sourceId: source.sourceId, permission: "read" }],
    theme: DEFAULT_THEME, layouts: [],
  });
  vi.spyOn(api, "loadDataSource").mockResolvedValue({
    source, rows: [], sheetName: source.sheetName, sheetNames: [source.sheetName],
    fields: ["ts", "deviceId", "vwc_pct", "vwc_coco_pct", "vwc_rock_pct", "ec_bulk_dsm", "ec_pore_dsm", "temperature_c", "battery_pct"],
  });
  vi.spyOn(api, "loadSourceEvents").mockResolvedValue({ events: [], replacements: [] });
  useApp.getState().setUser({ email, idToken: "synthetic-token" });
  return render(<Dashboard />);
}

async function expectUsableDashboard(view: ReturnType<typeof fixture>) {
  await waitFor(() => expect(view.getByRole("combobox", { name: "培地：" })).toBeInTheDocument());
  expect(view.queryByRole("combobox", { name: "データソース：" })).not.toBeInTheDocument();
  expect(view.getByText("Soil Sensor Monitor")).toBeInTheDocument();
  expect(view.getByRole("option", { name: "24時間" })).toHaveProperty("selected", true);
  expect(view.container.firstElementChild).toHaveStyle({ background: "#123456" });
  fireEvent.click(view.getByRole("button", { name: "編集モード" }));
  fireEvent.click(view.getByRole("button", { name: "表示設定" }));
  expect(view.getByRole("dialog", { name: "ダッシュボード設定" })).toBeInTheDocument();
}

afterEach(() => {
  cleanup();
  useApp.getState().setUser(null);
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("dashboard recovery from damaged stored settings", () => {
  it("closes the settings dialog with Escape", async () => {
    const view = fixture({});
    await expectUsableDashboard(view);
    fireEvent.keyDown(view.getByRole("dialog", { name: "ダッシュボード設定" }), { key: "Escape" });
    expect(view.queryByRole("dialog", { name: "ダッシュボード設定" })).not.toBeInTheDocument();
  });

  it("keeps keyboard focus inside the settings dialog", async () => {
    const view = fixture({});
    await expectUsableDashboard(view);
    const dialog = view.getByRole("dialog", { name: "ダッシュボード設定" });
    const focusable = dialog.querySelectorAll<HTMLElement>(
      "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])",
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("preserves drafts across categories and discards them on cancel", async () => {
    const view = fixture({});
    await expectUsableDashboard(view);
    const checkbox = view.getByRole("checkbox", { name: "events のラベルを表示" });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    fireEvent.click(view.getByRole("button", { name: "Y軸" }));
    expect(view.getByRole("heading", { name: "パネル設定（Y軸）" })).toBeVisible();
    expect(view.queryByRole("checkbox", { name: "events のラベルを表示" })).not.toBeInTheDocument();
    fireEvent.click(view.getByRole("button", { name: "表示", pressed: false }));
    expect(view.getByRole("checkbox", { name: "events のラベルを表示" })).not.toBeChecked();
    fireEvent.click(view.getByRole("button", { name: "キャンセル" }));
    fireEvent.click(view.getByRole("button", { name: "表示設定" }));
    expect(view.getByRole("checkbox", { name: "events のラベルを表示" })).toBeChecked();
  });

  it("applies drafts from different categories only on save", async () => {
    const view = fixture({});
    await expectUsableDashboard(view);
    fireEvent.click(view.getByRole("checkbox", { name: "events のラベルを表示" }));
    fireEvent.click(view.getByRole("button", { name: "Y軸" }));
    const min = view.getAllByRole("spinbutton")[0];
    fireEvent.change(min, { target: { value: "12" } });
    fireEvent.click(view.getByRole("button", { name: "保存" }));
    const saved = JSON.parse(localStorage.getItem("soil-sensor-settings-viewer@example.test")!);
    expect(saved.showEventLabels).toBe(false);
    expect(Object.values(saved.panelSettings).some((panel) => (panel as { yMin?: number }).yMin === 12)).toBe(true);
  });

  it.each([
    { field: "userChartPanels", value: "broken" },
    { field: "substrateTypes", value: null },
  ])("displays usable controls while retaining valid settings when $field is invalid", async ({ field, value }) => {
    const view = fixture({ [field]: value });
    await expectUsableDashboard(view);
  });

  it("uses the default substrate and layout for a source named after an inherited property", async () => {
    const view = fixture({ substrateTypes: {}, layoutsBySource: {} }, "toString");
    await expectUsableDashboard(view);
    expect(view.getByRole("option", { name: "一般土壌" })).toHaveProperty("selected", true);
  });

  it("preserves each substrate's saved layout across switches and reloads", async () => {
    const soil = [{ i: "vwc", x: 0, y: 3, w: 6, h: 4 }];
    const rock = [{ i: "vwc_rock", x: 0, y: 5, w: 8, h: 4 }];
    const other = [{ i: "vwc", x: 2, y: 2, w: 6, h: 4 }];
    const view = fixture({
      layoutsBySource: { [defaultSource.sourceId]: soil, other },
      layoutsBySubstrate: { [defaultSource.sourceId]: { rockwool: rock } },
    });
    await waitFor(() => expect(view.getByRole("combobox", { name: "培地：" })).toBeInTheDocument());
    const substrate = view.getByRole("combobox", { name: "培地：" });
    const saved = () => JSON.parse(localStorage.getItem("soil-sensor-settings-viewer@example.test")!);

    fireEvent.change(substrate, { target: { value: "rockwool" } });
    expect(saved().layoutsBySource).toEqual({ [defaultSource.sourceId]: rock, other });
    expect(saved().layoutsBySubstrate[defaultSource.sourceId].soil).toEqual(soil);
    fireEvent.change(substrate, { target: { value: "soil" } });
    expect(saved().layoutsBySource).toEqual({ [defaultSource.sourceId]: soil, other });
    expect(saved().layoutsBySubstrate[defaultSource.sourceId].rockwool).toEqual(rock);

    view.unmount();
    const reloaded = render(<Dashboard />);
    await waitFor(() => expect(reloaded.getByRole("combobox", { name: "培地：" })).toHaveValue("soil"));
    fireEvent.change(reloaded.getByRole("combobox", { name: "培地：" }), { target: { value: "rockwool" } });
    expect(saved().layoutsBySource[defaultSource.sourceId]).toEqual(rock);
  });

  it("preserves previous layouts when a preset changes substrates", async () => {
    const soil = [{ i: "vwc", x: 0, y: 3, w: 6, h: 4 }];
    const other = [{ i: "vwc", x: 0, y: 2, w: 6, h: 4 }];
    const presetLayout = [{ i: "vwc_rock", x: 0, y: 4, w: 8, h: 4 }];
    const view = fixture({
      layoutsBySource: { [defaultSource.sourceId]: soil, other },
      savedPresets: [{
        id: "preset", name: "Rock", createdAt: "2026-01-01T00:00:00Z",
        sourceId: defaultSource.sourceId, layout: presetLayout, ftpSheetName: "sensor_raw",
        substrateTypes: { [defaultSource.sourceId]: "rockwool", other: "cocopeat" },
        dateRange: { type: "all" }, panelSettings: {}, deviceColors: {},
      }],
    });
    await expectUsableDashboard(view);
    fireEvent.click(view.getByRole("button", { name: "レイアウト" }));
    fireEvent.click(view.getByRole("button", { name: "読み込み" }));
    const saved = JSON.parse(localStorage.getItem("soil-sensor-settings-viewer@example.test")!);
    expect(saved.layoutsBySource[defaultSource.sourceId]).toEqual(presetLayout);
    expect(saved.layoutsBySubstrate[defaultSource.sourceId].soil).toEqual(soil);
    expect(saved.layoutsBySubstrate.other.soil).toEqual(other);
    expect(saved.sheetName).toBe("sensor_raw");
    fireEvent.change(await view.findByRole("combobox", { name: "培地：" }), { target: { value: "soil" } });
    expect(JSON.parse(localStorage.getItem("soil-sensor-settings-viewer@example.test")!).layoutsBySource[defaultSource.sourceId]).toEqual(soil);
  });
});
