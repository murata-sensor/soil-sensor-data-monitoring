import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import Dashboard from "../components/Dashboard";
import * as api from "../api/sheets";
import { useApp } from "../store";
import { DEFAULT_THEME, type SourceRow } from "../types";

vi.mock("react-chartjs-2", () => ({ Line: () => null }));
vi.mock("react-grid-layout", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-grid-layout")>(),
  useContainerWidth: () => ({ width: 1200, containerRef: null }),
}));

afterEach(() => {
  cleanup();
  useApp.getState().setUser(null);
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("restores each substrate layout with the real responsive grid", async () => {
  vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.test/proxy");
  const email = "layout-test@example.test";
  const key = `soil-sensor-settings-${email}`;
  const source: SourceRow = {
    sourceId: "source", displayName: "Synthetic",
    spreadsheetId: "book", sheetName: "measurements", headerRow: 1,
    siteId: "site", tz: "Asia/Tokyo", accessMode: "proxy", enabled: true,
  };
  const soil = ["bec", "vwc", "pec", "temp", "bat"]
    .map((i, index) => ({ i, x: 0, y: index * 4, w: 12, h: 4 }));
  const rock = ["bec", "vwc_rock", "temp", "bat"]
    .map((i, index) => ({ i, x: 0, y: index * 4, w: 12, h: 4 }));
  localStorage.setItem(key, JSON.stringify({
    selectedSourceId: source.sourceId, dateRange: { type: "all" },
    layoutsBySource: { source: soil }, layoutsBySubstrate: { source: { rockwool: rock } },
  }));
  vi.spyOn(api, "loadAllRegistry").mockResolvedValue({
    sources: [source], users: [{ email, role: "viewer", enabled: true }],
    acl: [{ email, sourceId: source.sourceId, permission: "read" }],
    theme: DEFAULT_THEME, layouts: [],
  });
  vi.spyOn(api, "loadDataSource").mockResolvedValue({
    source, rows: [], sheetName: source.sheetName, sheetNames: [source.sheetName],
    fields: ["ts", "deviceId", "vwc_pct", "vwc_rock_pct", "ec_bulk_dsm", "ec_pore_dsm", "temperature_c", "battery_v"],
  });
  vi.spyOn(api, "loadSourceEvents").mockResolvedValue({ events: [], replacements: [] });
  useApp.getState().setSelectedSource(null);
  useApp.getState().setUser({ email, idToken: "synthetic-token" });
  const view = render(<Dashboard />);
  const select = await view.findByRole("combobox", { name: "培地：" });
  const positions = () => Object.fromEntries(
    JSON.parse(localStorage.getItem(key)!).layoutsBySource.source.map(
      (item: { i: string; y: number }) => [item.i, item.y],
    ),
  );
  await waitFor(() => expect(positions()).toMatchObject({ bec: 0, vwc: 4 }));
  fireEvent.change(select, { target: { value: "rockwool" } });
  await waitFor(() => expect(positions()).toMatchObject({ bec: 0, vwc_rock: 4 }));
  fireEvent.change(select, { target: { value: "soil" } });
  await waitFor(() => expect(positions()).toMatchObject({ bec: 0, vwc: 4 }));
});
