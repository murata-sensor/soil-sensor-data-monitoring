import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import Dashboard from "../components/Dashboard";
import * as api from "../api/sheets";
import { useApp } from "../store";
import { DEFAULT_THEME, type SourceRow } from "../types";

vi.mock("react-chartjs-2", () => ({
  Line: ({ data }: { data: { datasets: { label: string }[] } }) =>
    <div data-testid="chart">{data.datasets.map((dataset) => dataset.label).join(", ")}</div>,
}));
vi.mock("react-grid-layout", () => ({
  ResponsiveGridLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useContainerWidth: () => ({ width: 1200, containerRef: null }),
}));

afterEach(() => {
  cleanup();
  useApp.getState().setUser(null);
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("saves names by source, shows the device number, and discards cancelled edits", async () => {
  vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.test/proxy");
  const email = "name-test@example.test";
  const key = `soil-sensor-settings-${email}`;
  const sources: SourceRow[] = ["first", "second"].map((id) => ({
    sourceId: id, displayName: id,
    spreadsheetId: id, sheetName: "measurements", headerRow: 1,
    siteId: "site", tz: "Asia/Tokyo", accessMode: "proxy", enabled: true,
  }));
  localStorage.setItem(key, JSON.stringify({
    selectedSourceId: "first", dateRange: { type: "all" },
    deviceNamesBySource: { second: { device: "Second location" } },
  }));
  vi.spyOn(api, "loadAllRegistry").mockResolvedValue({
    sources, users: [{ email, role: "viewer", enabled: true }],
    acl: sources.map((source) => ({ email, sourceId: source.sourceId, permission: "read" })),
    theme: DEFAULT_THEME, layouts: [],
  });
  vi.spyOn(api, "loadDataSource").mockImplementation(async (source) => ({
    source, sheetName: source.sheetName, sheetNames: [source.sheetName], fields: ["ts", "deviceId", "vwc_pct"],
    rows: [{ deviceId: "device", ts: "2020-01-02T03:04:05Z", vwc_pct: 12 }],
  }));
  vi.spyOn(api, "loadSourceEvents").mockResolvedValue({ events: [], replacements: [] });
  useApp.getState().setSelectedSource(null);
  useApp.getState().setUser({ email, idToken: "synthetic-token" });
  const view = render(<Dashboard />);
  await view.findByRole("region", { name: "データの更新状況" });
  fireEvent.click(view.getByRole("button", { name: "編集モード" }));
  fireEvent.click(view.getByRole("button", { name: "表示設定" }));
  fireEvent.change(view.getByRole("textbox", { name: "device の表示名" }), { target: { value: "  Greenhouse  " } });
  fireEvent.click(view.getByRole("button", { name: "キャンセル" }));
  fireEvent.click(view.getByRole("button", { name: "表示設定" }));
  expect(view.getByRole("textbox", { name: "device の表示名" })).toHaveValue("");
  fireEvent.change(view.getByRole("textbox", { name: "device の表示名" }), { target: { value: "  Greenhouse  " } });
  fireEvent.click(view.getByRole("button", { name: "保存" }));
  expect(JSON.parse(localStorage.getItem(key)!).deviceNamesBySource).toEqual({
    first: { device: "Greenhouse" }, second: { device: "Second location" },
  });
  const updates = view.getByRole("region", { name: "データの更新状況" });
  const deviceList = updates.querySelector<HTMLElement>('[data-testid="latest-device-list"]')!;
  expect(within(deviceList).getByText("Greenhouse (device)")).toBeInTheDocument();
  expect(view.getAllByTestId("chart")[0]).toHaveTextContent("Greenhouse (device)");

  fireEvent.change(view.getByRole("combobox", { name: "データソース：" }), { target: { value: "second" } });
  await waitFor(() => {
    const updatedList = view.getByRole("region", { name: "データの更新状況" })
      .querySelector<HTMLElement>('[data-testid="latest-device-list"]')!;
    expect(within(updatedList).getByText("Second location (device)")).toBeInTheDocument();
  });
  fireEvent.change(view.getByRole("combobox", { name: "表示期間：" }), { target: { value: "last7d" } });
  fireEvent.click(view.getByRole("button", { name: "表示設定" }));
  expect(view.getByRole("textbox", { name: "device の表示名" })).toHaveValue("Second location");
});

it("persists hidden sensors and removes them from dashboard views without deleting their data", async () => {
  vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.test/proxy");
  const email = "hidden-device-test@example.test";
  const key = `soil-sensor-settings-${email}`;
  const source: SourceRow = {
    sourceId: "first", displayName: "First",
    spreadsheetId: "first", sheetName: "measurements", headerRow: 1,
    siteId: "site", tz: "Asia/Tokyo", accessMode: "proxy", enabled: true,
  };
  const rows = [
    { deviceId: "active", ts: new Date().toISOString(), vwc_pct: 20 },
    { deviceId: "retired", ts: new Date().toISOString(), vwc_pct: 30 },
  ];
  localStorage.setItem(key, JSON.stringify({
    selectedSourceId: source.sourceId, dateRange: { type: "all" },
  }));
  vi.spyOn(api, "loadAllRegistry").mockResolvedValue({
    sources: [source], users: [{ email, role: "viewer", enabled: true }],
    acl: [{ email, sourceId: source.sourceId, permission: "read" }],
    theme: DEFAULT_THEME, layouts: [],
  });
  vi.spyOn(api, "loadDataSource").mockResolvedValue({
    source, rows, sheetName: source.sheetName, sheetNames: [source.sheetName], fields: ["ts", "deviceId", "vwc_pct"],
  });
  vi.spyOn(api, "loadSourceEvents").mockResolvedValue({ events: [], replacements: [] });
  useApp.getState().setSelectedSource(null);
  useApp.getState().setUser({ email, idToken: "synthetic-token" });
  const view = render(<Dashboard />);
  await view.findByRole("region", { name: "データの更新状況" });
  fireEvent.click(view.getByRole("button", { name: "編集モード" }));
  expect(view.getAllByTestId("chart")[0]).toHaveTextContent("active");
  expect(view.getAllByTestId("chart")[0]).toHaveTextContent("retired");

  fireEvent.click(view.getByRole("button", { name: "表示設定" }));
  const retiredVisibility = view.getByRole("checkbox", { name: "retired を表示" });
  expect(retiredVisibility).toBeChecked();
  fireEvent.click(retiredVisibility);
  fireEvent.click(view.getByRole("button", { name: "保存" }));

  await waitFor(() => expect(view.getAllByTestId("chart")[0]).not.toHaveTextContent("retired"));
  expect(view.getAllByTestId("chart")[0]).toHaveTextContent("active");
  expect(JSON.parse(localStorage.getItem(key)!).hiddenDevicesBySource).toEqual({ first: { retired: true } });
  const updates = view.getByRole("region", { name: "データの更新状況" });
  const deviceList = updates.querySelector<HTMLElement>('[data-testid="latest-device-list"]')!;
  expect(within(deviceList).getByText("active")).toBeInTheDocument();
  expect(within(deviceList).queryByText("retired")).not.toBeInTheDocument();

  fireEvent.click(view.getByText("測定項目・記録表"));
  fireEvent.click(view.getByText("測定値を表で確認"));
  const table = await view.findByRole("table");
  expect(table).toHaveTextContent("active");
  expect(table).not.toHaveTextContent("retired");

  fireEvent.click(view.getByRole("button", { name: "表示設定" }));
  fireEvent.click(view.getByRole("checkbox", { name: "active を表示" }));
  fireEvent.click(view.getByRole("button", { name: "保存" }));
  expect(await view.findByText("表示中のセンサーがありません")).toBeInTheDocument();
  expect(view.getByRole("button", { name: "センサーの表示設定" })).toBeInTheDocument();
  expect(view.queryByRole("region", { name: "データの更新状況" })).not.toBeInTheDocument();
});
