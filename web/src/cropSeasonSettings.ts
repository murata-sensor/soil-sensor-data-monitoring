import { isRecord } from "./configValidation";
import type { CropSeasonDefinition, CropSeasonMode, CropSeasonSettings } from "./types";

export const DEFAULT_CROP_SEASON_SETTINGS: CropSeasonSettings = {
  mode: "off",
  gapDays: 14,
  seasons: [],
};

function isMode(value: unknown): value is CropSeasonMode {
  return value === "off" || value === "auto" || value === "manual";
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validateCropSeasonSettings(settings: CropSeasonSettings): string | null {
  if (!isMode(settings.mode)) return "作期の設定方法を選択してください。";
  if (!Number.isInteger(settings.gapDays) || settings.gapDays < 1 || settings.gapDays > 365) {
    return "記録間隔は1〜365日の整数にしてください。";
  }
  if (!Array.isArray(settings.seasons) || settings.seasons.length > 50) {
    return "作期は最大50件まで設定できます。";
  }

  const names = new Set<string>();
  const seasons: CropSeasonDefinition[] = [];
  for (const season of settings.seasons) {
    const name = typeof season.name === "string" ? season.name.trim() : "";
    if (!name || name.length > 40 || !isIsoDate(season.start) || !isIsoDate(season.end)
        || season.start > season.end) {
      return "作期名と有効な開始日・終了日を入力してください。";
    }
    if (names.has(name)) return "作期名は重複しないようにしてください。";
    names.add(name);
    seasons.push({ name, start: season.start, end: season.end });
  }
  seasons.sort((a, b) => a.start.localeCompare(b.start));
  if (seasons.some((season, index) => index > 0 && season.start <= seasons[index - 1].end)) {
    return "作期の日付範囲は重複しないようにしてください。";
  }
  if (settings.mode === "manual" && seasons.length === 0) {
    return "手動設定では1件以上の作期を追加してください。";
  }
  return null;
}

export function parseCropSeasonSettings(value: unknown): CropSeasonSettings | undefined {
  if (!isRecord(value) || !isMode(value.mode)
      || typeof value.gapDays !== "number" || !Number.isInteger(value.gapDays)
      || !Array.isArray(value.seasons)) return undefined;
  const seasons: CropSeasonDefinition[] = [];
  for (const item of value.seasons) {
    if (!isRecord(item) || typeof item.name !== "string"
        || typeof item.start !== "string" || typeof item.end !== "string") return undefined;
    seasons.push({ name: item.name, start: item.start, end: item.end });
  }
  const settings = { mode: value.mode, gapDays: value.gapDays, seasons };
  return validateCropSeasonSettings(settings) ? undefined : settings;
}
