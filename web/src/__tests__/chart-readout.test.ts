import { expect, it } from "vitest";
import { findClosestChartTimestamp, getSynchronizedChartValues } from "../chartReadout";

it("chooses one shared reference time and each series' nearest available value", () => {
  const datasets = [
    { label: "Sensor A", data: [{ x: 1_000, y: 10 }, { x: 3_000, y: 30 }] },
    { label: "Sensor B", data: [{ x: 1_100, y: 11 }, { x: 3_100, y: 31 }] },
  ];

  const timestamp = findClosestChartTimestamp(datasets, 2_900);
  expect(timestamp).toBe(3_000);
  if (timestamp === null) throw new Error("expected a chart timestamp");
  expect(getSynchronizedChartValues(datasets, timestamp)).toEqual([
    { label: "Sensor A", color: undefined, x: 3_000, y: 30 },
    { label: "Sensor B", color: undefined, x: 3_100, y: 31 },
  ]);
});

it("ignores non-finite chart points and returns no readings when all series are empty", () => {
  const datasets = [{ label: "Sensor A", data: [{ x: Number.NaN, y: 10 }, { x: 1_000, y: Number.NaN }] }];
  expect(findClosestChartTimestamp(datasets, 500)).toBeNull();
  expect(getSynchronizedChartValues(datasets, 500)).toEqual([]);
});
