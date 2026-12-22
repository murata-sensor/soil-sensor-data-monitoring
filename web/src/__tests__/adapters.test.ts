import { describe, expect, it } from "vitest";
import { toNormalized } from "../adapters";
import { parseSourceEvents, resolveAllowedSources } from "../api/sheets";
import { applyDeviceReplacements, applyReplacementsToLayout } from "../deviceReplacements";
import type { LayoutConfig } from "../layoutConfig";
import type { AclRow, SourceRow, UserRow } from "../types";

describe("measurement rows", () => {
  it("keeps header capabilities independently of sparse values and ignores unsupported fields", () => {
    const result = toNormalized([
      ["battery_v", "ts", "deviceId", "vwc_pct", "sensorNumber", "constructor"],
      ["", "2026-06-15T09:05:00+09:00", " Device A ", "0", "01", "ignored"],
      [],
      ["Infinity", "2026-06-15T09:06:00+09:00", "Device B"],
    ]);
    expect(result).toEqual({
      fields: ["battery_v", "ts", "deviceId", "vwc_pct", "sensorNumber"],
      rows: [
        { ts: "2026-06-15T09:05:00+09:00", deviceId: "Device A", vwc_pct: 0, sensorNumber: "01" },
        { ts: "2026-06-15T09:06:00+09:00", deviceId: "Device B" },
      ],
    });
  });
});

describe("device replacements", () => {
  it("joins readings at the replacement time without changing sensor numbers or raw rows", () => {
    const { rows } = toNormalized([
      ["ts", "deviceId", "sensorNumber", "vwc_pct"],
      ["2026-09-24 08:59:00+09:00", "fac", "1", "52"],
      ["2026-09-24 09:00:00+09:00", "1c98", "1", "53"],
      ["2026-09-24 08:59:00+09:00", "1c98", "2", "54"],
      ["2026-09-24 09:00:00+09:00", "other", "1", "55"],
    ]);
    const displayRows = applyDeviceReplacements(rows, [
      { oldDeviceId: "fac", newDeviceId: "1c98", effectiveFrom: "2026-09-24T09:00:00+09:00" },
    ]);
    expect(displayRows.map((row) => row.deviceId)).toEqual(["fac", "fac", "1c98", "other"]);
    expect(displayRows.map((row) => row.sensorNumber)).toEqual(["1", "1", "2", "1"]);
    expect(rows[1].deviceId).toBe("1c98");
  });

  it("reads replacement columns even when the chart event is hidden", () => {
    const result = parseSourceEvents([
      ["date", "label", "color", "deviceId", "enabled", "oldDeviceId", "newDeviceId"],
      ["2026-09-24T09:00:00+09:00", "送信機交換", "", "fac", "FALSE", "fac", "1c98"],
      ["2026-09-25 09:00:00+09:00", "水やり", "#22c55e", "*", "TRUE"],
      ["2026-09-26 09:00:00+09:00", "無効", "", "", "FALSE", "", ""],
    ]);
    expect(result.replacements).toEqual([{
      oldDeviceId: "fac", newDeviceId: "1c98", effectiveFrom: "2026-09-24T09:00:00+09:00",
    }]);
    expect(result.events.map((event) => event.label)).toEqual(["水やり"]);
  });

  it("keeps a series under its original ID across multiple replacements", () => {
    const rows = [
      { ts: "2026-09-24T09:00:00+09:00", deviceId: "1c98" },
      { ts: "2026-10-01T09:00:00+09:00", deviceId: "next" },
    ];
    expect(applyDeviceReplacements(rows, [
      { oldDeviceId: "fac", newDeviceId: "1c98", effectiveFrom: "2026-09-24T09:00:00+09:00" },
      { oldDeviceId: "1c98", newDeviceId: "next", effectiveFrom: "2026-10-01T09:00:00+09:00" },
    ]).map((row) => row.deviceId)).toEqual(["fac", "fac"]);
  });

  it("resolves the new address in annual layout filters without changing labels", () => {
    const layout: LayoutConfig = {
      sourceId: "tohoku-ftp", year: 2026, devices: ["1c98"], deviceLabels: ["2026 transmitter 1c98"],
      panels: [
        { type: "chart", id: "vwc", title: "VWC", metric: "vwc_pct", deviceRef: 0,
          position: { x: 0, y: 0, w: 6, h: 3 } },
        { type: "gauge", id: "battery", title: "Battery", deviceFilter: ["1c98"],
          position: { x: 0, y: 3, w: 6, h: 2 } },
      ],
    };
    const mapped = applyReplacementsToLayout(layout, [
      { oldDeviceId: "fac", newDeviceId: "1c98", effectiveFrom: "2026-09-24T09:00:00+09:00" },
    ], 2026, "Asia/Tokyo");
    expect(mapped.devices).toEqual(["fac"]);
    expect(mapped.deviceLabels).toEqual(["2026 transmitter 1c98"]);
    expect(mapped.panels[1]).toMatchObject({ deviceFilter: ["fac"] });
    expect(layout.devices).toEqual(["1c98"]);
  });

  it("joins readings with local timestamps using the source timezone", () => {
    const oldId = "original-device";
    const { rows } = toNormalized([
      ["vwc_pct", "deviceId", "ts"],
      ["25", oldId, "2026-09-24 08:59:00"],
      ["26", "replacement", "2026-09-24 09:00:00"],
    ]);
    expect(applyDeviceReplacements(rows, [
      { oldDeviceId: oldId, newDeviceId: "replacement", effectiveFrom: "2026-09-24T09:00:00+09:00" },
    ], "Asia/Tokyo").map((row) => row.deviceId)).toEqual([oldId, oldId]);
  });
});

describe("resolveAllowedSources", () => {
  const sources: SourceRow[] = [
    { sourceId: "s1", displayName: "S1",
      spreadsheetId: "x", sheetName: "Sheet1", headerRow: 1,
      siteId: "a", tz: "Asia/Tokyo", accessMode: "direct", enabled: true },
    { sourceId: "s2", displayName: "S2",
      spreadsheetId: "y", sheetName: "Sheet1", headerRow: 1,
      siteId: "b", tz: "Asia/Tokyo", accessMode: "direct", enabled: true },
    { sourceId: "s3", displayName: "S3",
      spreadsheetId: "z", sheetName: "sensor_raw", headerRow: 1,
      siteId: "c", tz: "Asia/Tokyo", accessMode: "direct", enabled: false },
  ];
  const users: UserRow[] = [
    { email: "admin@example.com", role: "admin", enabled: true },
    { email: "v@example.com", role: "viewer", enabled: true },
    { email: "disabled@example.com", role: "viewer", enabled: false },
  ];
  const acl: AclRow[] = [
    { email: "v@example.com", sourceId: "s1", permission: "read" },
  ];

  it("admin sees all enabled sources, ignoring acl rows", () => {
    expect(resolveAllowedSources("admin@example.com", sources, users, acl)
      .map((s) => s.sourceId)).toEqual(["s1", "s2"]);
  });
  it("viewer sees only acl-listed sources", () => {
    expect(resolveAllowedSources("v@example.com", sources, users, acl)
      .map((s) => s.sourceId)).toEqual(["s1"]);
  });
  it("unknown / disabled email gets nothing", () => {
    expect(resolveAllowedSources("nope@example.com", sources, users, acl)).toEqual([]);
    expect(resolveAllowedSources("disabled@example.com", sources, users, acl)).toEqual([]);
  });
  it("wildcard acl returns all enabled sources", () => {
    const acl2: AclRow[] = [{ email: "v@example.com", sourceId: "*", permission: "read" }];
    expect(resolveAllowedSources("v@example.com", sources, users, acl2)
      .map((s) => s.sourceId)).toEqual(["s1", "s2"]);
  });
  it("matches acl rows even when email and sourceId casing differ", () => {
    const users2: UserRow[] = [
      { email: " Viewer@Example.com ", role: "viewer", enabled: true },
    ];
    const acl2: AclRow[] = [
      { email: "viewer@example.com", sourceId: " S1 ", permission: "read" },
    ];
    expect(resolveAllowedSources("viewer@example.com", sources, users2, acl2)
      .map((s) => s.sourceId)).toEqual(["s1"]);
  });
});
