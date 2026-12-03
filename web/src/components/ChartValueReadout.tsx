import { format } from "date-fns";
import { getSynchronizedChartValues, type ChartReadoutDataset } from "../chartReadout";

export function ChartValueReadout({
  datasets,
  timestamp,
  onClose,
}: {
  datasets: ChartReadoutDataset[];
  timestamp: number;
  onClose: () => void;
}) {
  const values = getSynchronizedChartValues(datasets, timestamp);
  if (!values.length) return null;

  return (
    <section
      aria-label="グラフの選択時刻の測定値"
      aria-live="polite"
      className="absolute inset-x-1 bottom-1 z-10 max-h-40 overflow-y-auto rounded-lg border border-slate-300 bg-white/95 p-2 text-slate-900 shadow-lg sm:inset-x-2 sm:bottom-2"
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-xs font-medium">
          選択時刻 {format(timestamp, "yyyy/MM/dd HH:mm:ss")}
        </p>
        <button type="button" className="min-h-8 shrink-0 rounded px-2 text-xs underline" onClick={onClose}>
          閉じる
        </button>
      </div>
      <p className="mb-1 text-[10px] text-slate-600">
        各系列の最寄りの測定値です。時刻が異なる値は測定時刻も表示します。
      </p>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
        {values.map((value, index) => (
          <li key={`${value.label}-${index}`} className="min-w-0 border-t border-slate-100 pt-1">
            <span className="block truncate text-xs" title={value.label} style={{ color: value.color }}>
              {value.label}
            </span>
            <strong className="block text-lg leading-tight">
              {value.y.toLocaleString("ja-JP", { maximumSignificantDigits: 6 })}
            </strong>
            {value.x !== timestamp && (
              <time className="block text-[10px] text-slate-600" dateTime={new Date(value.x).toISOString()}>
                測定 {format(value.x, "MM/dd HH:mm:ss")}
              </time>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
