import { describe, expect, it } from "vitest";
import { findCropSeasons, getCropSeasons } from "../cropSeasons";
import { DEFAULT_CROP_SEASON_SETTINGS, parseCropSeasonSettings, validateCropSeasonSettings } from "../cropSeasonSettings";

describe("findCropSeasons", () => {
  it("splits sorted, deduplicated records only after a gap longer than 14 days", () => {
    const rows = [
      { deviceId: "sensor-b", ts: "2026-02-01T01:00:00Z" },
      { deviceId: "sensor-a", ts: "2026-01-15T00:00:00Z" },
      { deviceId: "sensor-a", ts: "2026-01-01T00:00:00Z" },
      { deviceId: "sensor-b", ts: "2026-01-15T00:00:00Z" },
      { deviceId: "sensor-a", ts: "invalid" },
    ];

    expect(findCropSeasons(rows)).toEqual([
      {
        id: String(Date.parse("2026-01-01T00:00:00Z")),
        startMs: Date.parse("2026-01-01T00:00:00Z"),
        endMs: Date.parse("2026-01-15T00:00:00Z"),
        estimated: true,
      },
      {
        id: String(Date.parse("2026-02-01T01:00:00Z")),
        startMs: Date.parse("2026-02-01T01:00:00Z"),
        endMs: Date.parse("2026-02-01T01:00:00Z"),
        estimated: true,
      },
    ]);
  });

  it("returns no periods when rows have no valid timestamps", () => {
    expect(findCropSeasons([{ ts: "invalid" }, {}])).toEqual([]);
  });

  it("uses the source gap threshold and only activates when auto is configured", () => {
    const rows = [
      { ts: "2026-01-01T00:00:00Z" },
      { ts: "2026-01-10T00:00:00Z" },
      { ts: "2026-01-25T00:00:00Z" },
    ];
    expect(getCropSeasons(rows, { mode: "off", gapDays: 5, seasons: [] })).toEqual([]);
    expect(getCropSeasons(rows, { mode: "auto", gapDays: 10, seasons: [] })).toHaveLength(2);
    expect(getCropSeasons(rows, { mode: "auto", gapDays: 20, seasons: [] })).toHaveLength(1);
  });

  it("uses named manual date ranges and rejects overlapping definitions", () => {
    const settings = parseCropSeasonSettings({
      mode: "manual",
      gapDays: 14,
      seasons: [{ name: "春作", start: "2026-03-01", end: "2026-07-31" }],
    });
    expect(settings).toBeDefined();
    expect(getCropSeasons([], settings!)).toMatchObject([
      { name: "春作", estimated: false },
    ]);

    expect(validateCropSeasonSettings({
      mode: "manual",
      gapDays: 14,
      seasons: [
        { name: "春作", start: "2026-03-01", end: "2026-07-31" },
        { name: "秋作", start: "2026-07-31", end: "2026-10-01" },
      ],
    })).toMatch(/重複/);
    expect(parseCropSeasonSettings({ mode: "unknown" })).toBeUndefined();
    expect(DEFAULT_CROP_SEASON_SETTINGS).toEqual({ mode: "off", gapDays: 14, seasons: [] });
  });
});
