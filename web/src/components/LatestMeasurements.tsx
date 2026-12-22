import { useEffect, useId, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import type { NormalizedRow, NumericField } from "../adapters/normalized";
import { deviceDisplayName, parseTs } from "../settings";
import type { Metric } from "../types";

const MEASUREMENT_FIELDS: { field: NumericField; label: string }[] = [
  { field: "temperature_c", label: "温度" },
  { field: "vwc_pct", label: "VWC 土壌" },
  { field: "vwc_rock_pct", label: "VWC ロックウール" },
  { field: "vwc_coco_pct", label: "VWC ココピート" },
  { field: "ec_bulk_dsm", label: "Bulk EC" },
  { field: "ec_pore_dsm", label: "Pore EC" },
  { field: "ec_pore_coco_dsm", label: "Pore EC ココピート" },
  { field: "battery_v", label: "電池電圧" },
  { field: "battery_pct", label: "電池残量" },
  { field: "air_temp_c", label: "外気温" },
  { field: "precip_1h_mm", label: "1h 降水量" },
  { field: "sunshine_1h_h", label: "1h 日照時間" },
];

const LONGEST_EXPECTED_GAP_MS = 7 * 86_400_000;

interface DeviceMeasurements {
  latest: number | null;
  metrics: Partial<Record<NumericField, number | null>>;
}

export function formatElapsed(timestamp: number, now: number): string {
  const difference = now - timestamp;
  if (difference < 0) return "未来日時";
  if (difference < 60_000) return "1分未満";
  if (difference < 3_600_000) return `${Math.floor(difference / 60_000)}分前`;
  if (difference < 86_400_000) return `${Math.floor(difference / 3_600_000)}時間前`;
  return `${Math.floor(difference / 86_400_000)}日前`;
}

function MeasurementTime({ timestamp, now }: { timestamp: number | null; now: number }) {
  if (timestamp === null) return <span>日時不明</span>;
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <time dateTime={new Date(timestamp).toISOString()}>{format(timestamp, "yyyy/MM/dd HH:mm:ss")}</time>
      <span className="text-xs text-slate-600">{formatElapsed(timestamp, now)}</span>
    </span>
  );
}

function DeviceMeasurementList({
  devices, availableMetrics, deviceNames, now,
}: {
  devices: [string, DeviceMeasurements][];
  availableMetrics: { field: NumericField; label: string }[];
  deviceNames?: Record<string, string>;
  now: number;
}) {
  if (devices.length === 0) return <p className="mt-2 text-sm">測定日時を確認できません</p>;

  return (
    <ul data-testid="latest-device-list" className="mt-2 space-y-2">
      {devices.map(([id, device]) => (
        <li key={id}>
          <details className="group rounded-lg border border-slate-200 px-3 py-2">
            <summary className="flex min-w-0 cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 font-medium">{id ? deviceDisplayName(id, deviceNames) : "装置番号なし"}</span>
              <span className="text-sm">
                <MeasurementTime timestamp={device.latest} now={now} />
              </span>
              {device.latest !== null && now - device.latest >= LONGEST_EXPECTED_GAP_MS && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                  7日以上記録なし
                </span>
              )}
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180">
                <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </summary>
            <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 border-t border-slate-100 pt-3 sm:grid-cols-2">
              {availableMetrics.map(({ field, label }) => (
                <div key={field} className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-xs font-medium text-slate-600">{label}</dt>
                  <dd className="text-sm">
                    <MeasurementTime timestamp={device.metrics[field] ?? null} now={now} />
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </li>
      ))}
    </ul>
  );
}

export function LatestMeasurements({
  rows, deviceNames, metrics,
}: { rows: NormalizedRow[]; deviceNames?: Record<string, string>; metrics?: Metric[] }) {
  const now = Date.now();
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const [staleNoticeDismissed, setStaleNoticeDismissed] = useState(false);
  const detailsContentId = useId();
  const mobileDetailsRef = useRef<HTMLDetailsElement>(null);

  const { devices, availableMetrics } = useMemo(() => {
    const latestByDevice = new Map<string, DeviceMeasurements>();
    const metricSet = metrics ? new Set(metrics) : null;
    const fields = MEASUREMENT_FIELDS.filter(({ field }) =>
      (!metricSet || metricSet.has(field)) && rows.some((row) => Number.isFinite(row[field])));
    for (const row of rows) {
      const measurements = fields.filter(({ field }) => Number.isFinite(row[field]));
      if (!measurements.length) continue;
      const id = row.deviceId?.trim() || "";
      let device = latestByDevice.get(id);
      if (!device) {
        device = { latest: null, metrics: {} };
        latestByDevice.set(id, device);
      }
      const timestamp = row.ts ? parseTs(row.ts) : NaN;
      if (!Number.isFinite(timestamp)) continue;
      if (device.latest === null || timestamp > device.latest) device.latest = timestamp;
      for (const { field } of measurements) {
        const previous = device.metrics[field];
        if (previous === undefined || previous === null || timestamp > previous) {
          device.metrics[field] = timestamp;
        }
      }
    }
    return {
      devices: [...latestByDevice.entries()].sort(([aId, a], [bId, b]) => {
        if (a.latest === null) return b.latest === null ? aId.localeCompare(bId) : 1;
        if (b.latest === null) return -1;
        return a.latest - b.latest || aId.localeCompare(bId);
      }),
      availableMetrics: fields,
    };
  }, [rows, metrics]);

  const latestTimestamp = devices.reduce<number | null>((latest, [, device]) => (
    device.latest !== null && (latest === null || device.latest > latest) ? device.latest : latest
  ), null);
  const staleTimestamps = devices.flatMap(([, device]) => (
    device.latest !== null && now - device.latest >= LONGEST_EXPECTED_GAP_MS ? [device.latest] : []
  ));
  const longGapDeviceCount = staleTimestamps.length;
  const oldestStaleTimestamp = staleTimestamps[0] ?? null;
  const newestStaleTimestamp = staleTimestamps[staleTimestamps.length - 1] ?? null;
  const staleTimeRange = oldestStaleTimestamp === newestStaleTimestamp
    ? oldestStaleTimestamp === null ? "日時不明" : formatElapsed(oldestStaleTimestamp, now)
    : `${formatElapsed(oldestStaleTimestamp!, now)}〜${formatElapsed(newestStaleTimestamp!, now)}`;
  const latestSummary = devices.length === 0
    ? "日時不明"
    : `${devices.length}台・最新 ${latestTimestamp === null ? "日時不明" : formatElapsed(latestTimestamp, now)}`;
  const description = "取得済みデータ全体から表示します。経過時間は目安で、更新遅延の判定ではありません。7日以上新しい測定記録がない場合に注意を表示しますが、通信状態を判定するものではありません。日時はこの端末のタイムゾーンです。";

  useEffect(() => {
    if (longGapDeviceCount === 0) setStaleNoticeDismissed(false);
  }, [longGapDeviceCount]);

  return (
    <section aria-labelledby="latest-measurements-title" className="mb-3 rounded-xl border border-slate-200 bg-white px-3 py-1 text-slate-800 shadow-sm md:mb-4 md:px-4 md:py-3">
      <h2 id="latest-measurements-title" className="sr-only md:not-sr-only md:text-sm md:font-semibold">データの更新状況</h2>
      {longGapDeviceCount > 0 && !staleNoticeDismissed && (
        <div role="status" className="relative my-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 pr-12 text-sm text-amber-950">
          <span className="min-w-0 flex-1">
            {longGapDeviceCount}台の最終測定から7日以上経過しています（該当機器の最終記録は{staleTimeRange}）。測定間隔はデータソースによって異なります。
          </span>
          <button
            type="button"
            aria-label="通知を一時的に閉じる"
            title="この画面で一時的に非表示にします"
            className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center rounded-md text-amber-900 hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800 sm:h-8 sm:w-8"
            onClick={() => setStaleNoticeDismissed(true)}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4">
              <path d="m6 6 8 8m0-8-8 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
      <div className="hidden md:block">
        <p className="mt-1 text-xs text-slate-600">{description}</p>
        <DeviceMeasurementList devices={devices} availableMetrics={availableMetrics} deviceNames={deviceNames} now={now} />
      </div>
      <details
        ref={mobileDetailsRef}
        className="group md:hidden"
      >
        <summary
          className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2"
          aria-controls={detailsContentId}
          aria-expanded={mobileDetailsOpen}
          onClick={() => setMobileDetailsOpen(!mobileDetailsRef.current?.open)}
        >
          <span className="text-sm font-semibold">
            {longGapDeviceCount > 0 && !staleNoticeDismissed ? "機器ごとの記録を見る" : "データの更新状況"}
          </span>
          {!(longGapDeviceCount > 0 && !staleNoticeDismissed) && (
            <span className="flex min-w-0 items-center gap-1 text-xs text-slate-600">{latestSummary}</span>
          )}
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180">
            <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div id={detailsContentId} className="pb-3">
          <p className="mt-1 text-xs text-slate-600">{description}</p>
          <DeviceMeasurementList devices={devices} availableMetrics={availableMetrics} deviceNames={deviceNames} now={now} />
        </div>
      </details>
    </section>
  );
}
