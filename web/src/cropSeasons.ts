import type { CropSeasonSettings } from "./types";
import type { NormalizedRow } from "./adapters";
import { dateRangeToMs, parseTs } from "./settings";

export interface CropSeason {
  id: string;
  startMs: number;
  endMs: number;
  name?: string;
  estimated: boolean;
}

export function findCropSeasons(rows: readonly NormalizedRow[], gapDays = 14): CropSeason[] {
  const timestamps = [...new Set(rows
    .map((row) => row.ts ? parseTs(row.ts) : NaN)
    .filter(Number.isFinite))]
    .sort((a, b) => a - b);
  if (timestamps.length === 0) return [];

  const gapMs = gapDays * 24 * 60 * 60 * 1000;
  const seasons: CropSeason[] = [];
  let startMs = timestamps[0];
  let previousMs = timestamps[0];
  for (const timestamp of timestamps.slice(1)) {
    if (timestamp - previousMs > gapMs) {
      seasons.push({ id: String(startMs), startMs, endMs: previousMs, estimated: true });
      startMs = timestamp;
    }
    previousMs = timestamp;
  }
  seasons.push({ id: String(startMs), startMs, endMs: previousMs, estimated: true });
  return seasons;
}

export function getCropSeasons(
  rows: readonly NormalizedRow[],
  settings: CropSeasonSettings | undefined,
): CropSeason[] {
  if (!settings || settings.mode === "off") return [];
  if (settings.mode === "auto") return findCropSeasons(rows, settings.gapDays);
  return settings.seasons.flatMap((season) => {
    const range = dateRangeToMs({ type: "custom", start: season.start, end: season.end });
    return range ? [{
      id: `manual:${season.start}:${season.end}`,
      startMs: range.start,
      endMs: range.end,
      name: season.name,
      estimated: false,
    }] : [];
  });
}
