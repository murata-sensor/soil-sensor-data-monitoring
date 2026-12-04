import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import type { NormalizedRow, NumericField } from "../adapters/normalized";
import { deviceDisplayName, parseTs } from "../settings";

const PAGE_SIZE = 25;
const COLUMNS: { field: NumericField; label: string }[] = [
  { field: "temperature_c", label: "温度 (℃)" },
  { field: "vwc_pct", label: "VWC 土壌 (%)" },
  { field: "vwc_rock_pct", label: "VWC ロックウール (%)" },
  { field: "vwc_coco_pct", label: "VWC ココピート (%)" },
  { field: "ec_bulk_dsm", label: "Bulk EC (dS/m)" },
  { field: "ec_pore_dsm", label: "Pore EC (dS/m)" },
  { field: "ec_pore_coco_dsm", label: "Pore EC ココピート (dS/m)" },
  { field: "battery_v", label: "電池電圧 (V)" },
];

function elapsed(ms: number): string {
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor(ms % 86400000 / 3600000);
  const minutes = Math.floor(ms % 3600000 / 60000);
  const seconds = ms % 60000 / 1000;
  return [
    days ? `${days}日` : "",
    hours ? `${hours}時間` : "",
    minutes ? `${minutes}分` : "",
    seconds || (!days && !hours && !minutes) ? `${seconds}秒` : "",
  ].filter(Boolean).join(" ");
}

export function MeasurementTable({
  rows, deviceNames, deviceFilter = "all", availableDeviceIds, onDeviceFilterChange,
}: {
  rows: NormalizedRow[];
  deviceNames?: Record<string, string>;
  deviceFilter?: string;
  availableDeviceIds?: string[];
  onDeviceFilterChange?: (deviceFilter: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [localDeviceFilter, setLocalDeviceFilter] = useState(deviceFilter);
  const selectedDeviceFilter = onDeviceFilterChange ? deviceFilter : localDeviceFilter;
  const setSelectedDeviceFilter = onDeviceFilterChange ?? setLocalDeviceFilter;
  return (
    <details className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 shadow-sm"
      onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">測定値を表で確認</summary>
      {open && (
        <MeasurementTableContent
          rows={rows}
          deviceNames={deviceNames}
          deviceFilter={selectedDeviceFilter}
          deviceIds={availableDeviceIds}
          onDeviceFilterChange={setSelectedDeviceFilter}
        />
      )}
    </details>
  );
}

function MeasurementTableContent({
  rows, deviceNames, deviceFilter, deviceIds: availableDeviceIds, onDeviceFilterChange,
}: {
  rows: NormalizedRow[];
  deviceNames?: Record<string, string>;
  deviceFilter: string;
  deviceIds?: string[];
  onDeviceFilterChange: (deviceFilter: string) => void;
}) {
  const [page, setPage] = useState(0);
  const rowDeviceIds = useMemo(() => [...new Set(rows.map((row) => row.deviceId ?? ""))].sort(), [rows]);
  const deviceIds = availableDeviceIds ?? rowDeviceIds;
  const selected = deviceFilter !== "all" && !deviceIds.includes(deviceFilter.slice(3)) ? "all" : deviceFilter;
  useEffect(() => setPage(0), [selected]);
  const entries = useMemo(() => {
    const sorted = rows
      .filter((row) => selected === "all" || (row.deviceId ?? "") === selected.slice(3))
      .map((row, index) => ({ row, index, ts: row.ts ? parseTs(row.ts) : NaN, interval: null as number | null }))
      .sort((a, b) => {
        if (!Number.isFinite(a.ts)) return Number.isFinite(b.ts) ? 1 : a.index - b.index;
        if (!Number.isFinite(b.ts)) return -1;
        return b.ts - a.ts || a.index - b.index;
      });
    const previousByDevice = new Map<string, number>();
    for (let i = sorted.length - 1; i >= 0; i--) {
      const entry = sorted[i];
      const id = entry.row.deviceId;
      if (!id || !Number.isFinite(entry.ts)) continue;
      const previous = previousByDevice.get(id);
      if (previous !== undefined) entry.interval = entry.ts - previous;
      previousByDevice.set(id, entry.ts);
    }
    return sorted;
  }, [rows, selected]);
  const lastPage = Math.max(0, Math.ceil(entries.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = entries.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const firstVisibleIndex = currentPage * PAGE_SIZE + 1;
  const lastVisibleIndex = currentPage * PAGE_SIZE + visible.length;

  return (
    <div className="mt-3">
      <p className="text-xs text-slate-600">
        選択中の表示期間の取り込み済みデータです。日時は端末のタイムゾーンで表示し、開くと取り込んだ文字列を確認できます。
        間隔は同じ装置の期間内の直前の記録との差で、欠測や異常の判定ではありません。
      </p>
      <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        装置：
        <select className="rounded border bg-white px-2 py-1" value={selected}
          onChange={(event) => { onDeviceFilterChange(event.target.value); setPage(0); }}>
          <option value="all">すべて</option>
          {deviceIds.map((id) => (
            <option key={id} value={`id:${id}`}>{id ? deviceDisplayName(id, deviceNames) : "装置番号なし"}</option>
          ))}
        </select>
      </label>
      {visible.length === 0 ? (
        <p className="mt-3">表示期間に記録がありません</p>
      ) : (
        <>
          <div
            role="region"
            aria-label="測定記録一覧"
            tabIndex={0}
            className="mt-3 max-h-[50vh] overflow-y-auto md:hidden"
            data-testid="measurement-cards"
          >
            <p className="sticky top-0 z-10 bg-white py-1 text-xs font-medium text-slate-600">
              測定記録 {firstVisibleIndex}〜{lastVisibleIndex}件 / {entries.length}件
            </p>
            <div className="space-y-2">
              {visible.map(({ row, index, ts, interval }) => (
                <article key={index} aria-label={`測定記録 ${index + 1}`} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <strong className="text-sm">{row.deviceId ? deviceDisplayName(row.deviceId, deviceNames) : "装置番号なし"}</strong>
                    {row.ts && Number.isFinite(ts) ? (
                      <time className="text-xs font-medium" dateTime={new Date(ts).toISOString()}>
                        {format(ts, ts % 1000 ? "yyyy/MM/dd HH:mm:ss.SSS" : "yyyy/MM/dd HH:mm:ss")}
                      </time>
                    ) : <span className="text-xs">{row.ts ? "日時を解釈できません" : "日時なし"}</span>}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    前の記録から：{interval === null ? "—" : elapsed(interval)}
                  </p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
                    {COLUMNS.filter(({ field }) => Number.isFinite(row[field])).map(({ field, label }) => (
                      <div key={field} className="min-w-0">
                        <dt className="text-xs text-slate-600">{label}</dt>
                        <dd className="truncate text-base font-semibold">{row[field]}</dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}
            </div>
          </div>
          <div className="mt-3 hidden max-h-96 overflow-auto md:block" role="region" aria-label="測定値の表" tabIndex={0}>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr>
                  {["装置", "記録日時", "前の記録から", ...COLUMNS.map((column) => column.label)].map((label) => (
                    <th key={label} scope="col" className="sticky top-0 whitespace-nowrap border-b border-slate-300 bg-white px-2 py-2">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map(({ row, index, ts, interval }) => (
                  <tr key={index}>
                    <td className="whitespace-nowrap border-b border-slate-100 px-2 py-2">{row.deviceId ? deviceDisplayName(row.deviceId, deviceNames) : "装置番号なし"}</td>
                    <td className="whitespace-nowrap border-b border-slate-100 px-2 py-2">
                      {row.ts && Number.isFinite(ts) ? (
                        <details>
                          <summary className="cursor-pointer">
                            <time dateTime={new Date(ts).toISOString()}>
                              {format(ts, ts % 1000 ? "yyyy/MM/dd HH:mm:ss.SSS" : "yyyy/MM/dd HH:mm:ss")}
                            </time>
                          </summary>
                          <span className="block whitespace-normal break-all">{row.ts}</span>
                        </details>
                      ) : row.ts ? `${row.ts}（日時を解釈できません）` : "日時なし"}
                    </td>
                    <td className="whitespace-nowrap border-b border-slate-100 px-2 py-2">{interval === null ? "—" : elapsed(interval)}</td>
                    {COLUMNS.map(({ field }) => (
                      <td key={field} className="whitespace-nowrap border-b border-slate-100 px-2 py-2">
                        {Number.isFinite(row[field]) ? row[field] : "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
              disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>前へ</button>
            <span>{currentPage + 1} / {lastPage + 1}ページ（{entries.length}件）</span>
            <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
              disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>次へ</button>
          </div>
          <div className="mt-3 text-right text-xs">
            <a className="inline-flex min-h-11 items-center py-2 text-sm text-sky-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700" href="#dashboard-top">ページ上部へ戻る</a>
          </div>
        </>
      )}
    </div>
  );
}
