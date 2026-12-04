export interface ChartReadoutPoint {
  x: number;
  y: number;
}

export const MAX_CONNECTED_GAP_MS = 3 * 60 * 60 * 1000;

export interface ChartReadoutDataset {
  label?: string;
  borderColor?: string;
  data: ChartReadoutPoint[];
}

export interface ChartReadoutValue {
  label: string;
  color?: string;
  x: number;
  y: number;
}

export function findClosestChartTimestamp(
  datasets: ChartReadoutDataset[],
  timestamp: number,
): number | null {
  let closest: number | null = null;
  let closestDistance = Infinity;
  for (const dataset of datasets) {
    for (const point of dataset.data) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      const distance = Math.abs(point.x - timestamp);
      if (distance < closestDistance) {
        closest = point.x;
        closestDistance = distance;
      }
    }
  }
  return closest;
}

export function getSynchronizedChartValues(
  datasets: ChartReadoutDataset[],
  timestamp: number,
): ChartReadoutValue[] {
  return datasets.flatMap((dataset) => {
    let closest: ChartReadoutPoint | undefined;
    let closestDistance = Infinity;
    for (const point of dataset.data) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      const distance = Math.abs(point.x - timestamp);
      if (distance < closestDistance) {
        closest = point;
        closestDistance = distance;
      }
    }
    return closest
      ? [{ label: dataset.label ?? "測定値", color: dataset.borderColor, x: closest.x, y: closest.y }]
      : [];
  });
}
