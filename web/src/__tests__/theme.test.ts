import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, getMeasurementPanels } from "../types";

describe("DEFAULT_THEME", () => {
  it("uses normalized metric keys", () => {
    const metrics = DEFAULT_THEME.panels.map((p) => p.metric);
    expect(metrics).toContain("vwc_pct");
    expect(metrics).toContain("ec_bulk_dsm");
    expect(metrics).toContain("battery_v");
  });
  it("fits on a 12-column grid", () => {
    for (const p of DEFAULT_THEME.panels) {
      expect(p.x + p.w).toBeLessThanOrEqual(12);
    }
  });
});

describe("measurement panels", () => {
  it("combines columns normally associated with different loggers without creating empty panels", () => {
    const panels = getMeasurementPanels(DEFAULT_THEME.panels,
      new Set(["temperature_c", "rssi_dbm", "battery_pct", "air_temp_c"]));
    expect(panels.map((panel) => [panel.id, panel.metric])).toEqual([
      ["temp", "temperature_c"], ["batp", "battery_pct"], ["airt", "air_temp_c"], ["rssi", "rssi_dbm"],
    ]);
  });

  it("keeps available series in combined substrate charts", () => {
    const panels = getMeasurementPanels(DEFAULT_THEME.panels, new Set(["vwc_rock_pct", "ec_pore_coco_dsm"]), "all");
    expect(panels.map((panel) => [panel.id, panel.metrics])).toEqual([
      ["vwc_all", ["vwc_rock_pct"]], ["ec_all", ["ec_pore_coco_dsm"]],
    ]);
  });
});
