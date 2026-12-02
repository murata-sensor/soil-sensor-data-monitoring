import { useMemo } from "react";
import { format } from "date-fns";
import type { NormalizedRow, NumericField } from "../adapters/normalized";
import { deviceDisplayName, parseTs } from "../settings";

const MEASUREMENT_FIELDS: NumericField[] = [
  "temperature_c", "vwc_pct", "vwc_coco_pct", "vwc_rock_pct",
  "ec_bulk_dsm", "ec_pore_dsm", "ec_pore_coco_dsm", "battery_v",
];

export function LatestMeasurements({ rows, deviceNames }: { rows: NormalizedRow[]; deviceNames?: Record<string, string> }) {
  const devices = useMemo(() => {
    const latest = new Map<string, number | null>();
    for (const row of rows) {
      if (!MEASUREMENT_FIELDS.some((field) => Number.isFinite(row[field]))) continue;
      const id = row.deviceId?.trim() || "";
      const timestamp = row.ts ? parseTs(row.ts) : NaN;
      if (!latest.has(id)) latest.set(id, null);
      const previous = latest.get(id);
      if (Number.isFinite(timestamp) && (previous == null || timestamp > previous)) {
        latest.set(id, timestamp);
      }
    }
    return [...latest.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [rows]);

  return (
    <section aria-labelledby="latest-measurements-title" className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-800 shadow-sm">
      <h2 id="latest-measurements-title" className="text-sm font-semibold">装置ごとの最新測定日時</h2>
      <p className="mt-1 text-xs text-slate-600">
        取得済みデータ全体から、温度・含水率・EC・電池電圧のいずれかがある行の最新日時を表示します。
        各項目の最新日時とは限りません。表示期間には連動せず、時刻はこの端末のタイムゾーンです。
      </p>
      {devices.length === 0 ? (
        <p className="mt-2 text-sm">測定日時を確認できません</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {devices.map(([id, timestamp]) => (
            <li key={id}>
              <span className="font-medium">{id ? deviceDisplayName(id, deviceNames) : "装置番号なし"}</span>{"："}
              {timestamp === null ? "日時不明" : <time dateTime={new Date(timestamp).toISOString()}>{format(timestamp, "yyyy/MM/dd HH:mm:ss")}</time>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
