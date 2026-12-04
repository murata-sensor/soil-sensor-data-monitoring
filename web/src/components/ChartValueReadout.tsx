import { format, isSameDay } from "date-fns";
import { getSynchronizedChartValues, type ChartReadoutDataset } from "../chartReadout";

export function ChartValueReadout({
  datasets,
  timestamp,
  onClose,
  chartTitle,
  isActive,
}: {
  datasets: ChartReadoutDataset[];
  timestamp: number;
  onClose: () => void;
  chartTitle: string;
  isActive: boolean;
}) {
  const values = getSynchronizedChartValues(datasets, timestamp);
  if (!values.length) return null;

  return (
    <section
      aria-label={`${chartTitle}の選択時刻の測定値`}
      aria-live={isActive ? "polite" : undefined}
      className="pointer-events-none absolute inset-x-1 top-1 z-10 rounded-md border border-sky-200 bg-white/80 px-2 py-1 text-slate-900 shadow-sm backdrop-blur-[1px]"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {isActive && (
          <div className="flex shrink-0 items-center gap-1">
            <time className="text-[10px] font-medium" dateTime={new Date(timestamp).toISOString()}>
              選択 {format(timestamp, "MM/dd HH:mm")}
            </time>
            <button type="button" className="pointer-events-auto min-h-7 rounded px-1 text-[10px] underline" onClick={onClose}>
              解除
            </button>
          </div>
        )}
        <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
        {values.map((value, index) => (
          <li key={`${value.label}-${index}`} className="flex min-w-0 items-baseline gap-1 text-[10px] leading-4">
            {values.length > 1 && (
              <span className="max-w-24 truncate" title={value.label} style={{ color: value.color }}>
                {value.label}:
              </span>
            )}
            <strong className="shrink-0 text-xs leading-tight">
              {value.y.toLocaleString("ja-JP", { maximumSignificantDigits: 6 })}
            </strong>
            {value.x !== timestamp && (
              <time className="shrink-0 text-[9px] text-slate-600" dateTime={new Date(value.x).toISOString()}>
                測定 {format(value.x, isSameDay(value.x, timestamp) ? "HH:mm" : "MM/dd HH:mm")}
              </time>
            )}
          </li>
        ))}
        </ul>
      </div>
    </section>
  );
}
