import { format } from "date-fns";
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
      className="mb-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-slate-900"
    >
      <div className="flex items-center justify-between gap-2">
        <time className="text-[10px] font-medium" dateTime={new Date(timestamp).toISOString()}>
          選択 {format(timestamp, "yyyy/MM/dd HH:mm")}
        </time>
        {isActive && (
          <button type="button" className="min-h-7 shrink-0 rounded px-1 text-[10px] underline" onClick={onClose}>
            選択解除
          </button>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-x-2">
        {values.map((value, index) => (
          <li key={`${value.label}-${index}`} className="flex min-w-0 items-baseline gap-1 text-[10px] leading-4">
            {values.length > 1 && (
              <span className="truncate" title={value.label} style={{ color: value.color }}>
                {value.label}:
              </span>
            )}
            <strong className="shrink-0 text-xs leading-tight">
              {value.y.toLocaleString("ja-JP", { maximumSignificantDigits: 6 })}
            </strong>
            {value.x !== timestamp && (
              <time className="truncate text-[9px] text-slate-600" dateTime={new Date(value.x).toISOString()}>
                測定 {format(value.x, "MM/dd HH:mm")}
              </time>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
