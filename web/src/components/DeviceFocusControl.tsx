import { deviceDisplayName } from "../settings";
import { useChartSelection } from "./ChartSelectionContext";

export function DeviceFocusControl({
  deviceIds,
  deviceNames,
}: {
  deviceIds: string[];
  deviceNames?: Record<string, string>;
}) {
  const { focusedDeviceId, setFocusedDeviceId } = useChartSelection();
  if (deviceIds.length < 2) return null;

  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
      <label htmlFor="chart-device-focus" className="shrink-0 font-medium">
        強調する機器
      </label>
      <select
        id="chart-device-focus"
        aria-label="強調する機器"
        value={focusedDeviceId ?? ""}
        onChange={(event) => setFocusedDeviceId(event.target.value || null)}
        className="min-h-9 max-w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
      >
        <option value="">なし</option>
        {deviceIds.map((deviceId) => (
          <option key={deviceId} value={deviceId}>
            {deviceDisplayName(deviceId, deviceNames)}
          </option>
        ))}
      </select>
      <span>ほかの機器の線も薄く表示します。</span>
    </div>
  );
}
