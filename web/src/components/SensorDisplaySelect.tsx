import { deviceDisplayName } from "../settings";

export function SensorDisplaySelect({
  deviceIds,
  deviceNames,
  filterValue,
  focusedDeviceId,
  onFilterChange,
  onFocusChange,
}: {
  deviceIds: string[];
  deviceNames?: Record<string, string>;
  filterValue: string;
  focusedDeviceId: string | null;
  onFilterChange: (value: string) => void;
  onFocusChange: (deviceId: string | null) => void;
}) {
  const focusableDeviceIds = deviceIds.filter(Boolean);
  const value = focusedDeviceId ? `focus:${focusedDeviceId}` : filterValue;

  return (
    <select
      id="dashboard-device-filter"
      aria-label="センサー："
      title={focusedDeviceId ? `強調: ${deviceDisplayName(focusedDeviceId, deviceNames)}` : undefined}
      value={value}
      onChange={(event) => {
        const selected = event.target.value;
        if (selected.startsWith("focus:")) {
          onFilterChange("all");
          onFocusChange(selected.slice("focus:".length));
        } else {
          onFocusChange(null);
          onFilterChange(selected);
        }
      }}
      className="w-20 min-w-0 max-w-40 rounded border bg-white px-1 py-1 text-xs sm:w-auto sm:px-2 sm:text-sm"
    >
      <option value="all">全センサー</option>
      {deviceIds.length > 0 && (
        <optgroup label="表示するセンサーを絞り込む">
          {deviceIds.map((deviceId) => (
            <option key={deviceId} value={`id:${deviceId}`}>
              {deviceId ? deviceDisplayName(deviceId, deviceNames) : "装置番号なし"}
            </option>
          ))}
        </optgroup>
      )}
      {focusableDeviceIds.length > 1 && (
        <optgroup label="機器を強調（ほかも表示）">
          {focusableDeviceIds.map((deviceId) => (
            <option key={deviceId} value={`focus:${deviceId}`}>
              強調: {deviceDisplayName(deviceId, deviceNames)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
