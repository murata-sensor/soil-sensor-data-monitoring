import { useEffect, useState } from "react";
import { loadBatteryWarnings, soilConditions, type BatteryWarning } from "../api/batteryNotifications";
import { watchBatteryPush } from "../batteryPush";
import { deviceDisplayName } from "../settings";

interface Props {
  sourceId: string;
  email: string;
  idToken: string;
  deviceNames?: Record<string, string>;
  revision: number;
  onOpenSettings: () => void;
}

export function BatteryWarnings({ sourceId, email, idToken, deviceNames, revision, onOpenSettings }: Props) {
  const [warnings, setWarnings] = useState<BatteryWarning[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    let stopWatching: (() => void) | undefined;
    const refresh = () => {
      if (!active || request) return;
      const current = new AbortController();
      request = current;
      void loadBatteryWarnings(sourceId, idToken, current.signal).then((result) => {
        if (!active) return;
        setWarnings(result);
        setFailed(false);
      }).catch(() => {
        if (active) setFailed(true);
      }).finally(() => { request = null; });
    };
    refresh();
    void watchBatteryPush(email, refresh).then((unsubscribe) => {
      if (active) stopWatching = unsubscribe;
      else unsubscribe();
    }).catch(() => console.error("バッテリーのプッシュ通知を待ち受けできませんでした。"));
    window.addEventListener("focus", refresh);
    const interval = window.setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60 * 1000);
    return () => {
      active = false;
      request?.abort();
      stopWatching?.();
      window.removeEventListener("focus", refresh);
      window.clearInterval(interval);
    };
  }, [sourceId, email, idToken, revision]);

  if (!warnings.length && !failed) return null;
  const hasSoilWarnings = warnings.some(({ condition }) => condition !== undefined);
  return (
    <section aria-label={hasSoilWarnings || failed ? "測定値の警告" : "バッテリー警告"}
      className="m-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
      {warnings.length > 0 && (
        <div role="alert">
          <h2 className="font-semibold">{hasSoilWarnings ? "しきい値の範囲外の機器があります" : "バッテリーが低下した機器があります"}</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {warnings.map(({ deviceId, value, unit, threshold, measuredAt, condition }) => (
              <li key={JSON.stringify([deviceId, condition])}>
                {deviceDisplayName(deviceId, deviceNames)}：
                {condition ? `${soilConditions[condition].metric} ` : hasSoilWarnings ? "バッテリー " : ""}
                {value} {unit}（{condition ? soilConditions[condition].limit : "しきい値"} {threshold} {unit}、
                {new Date(measuredAt).toLocaleString("ja-JP")}）
              </li>
            ))}
          </ul>
        </div>
      )}
      {failed && <p role="status" className="mt-1 text-sm">測定値の警告を更新できませんでした。時間をおいて再確認してください。</p>}
      <button type="button" onClick={onOpenSettings} className="mt-2 text-sm font-medium underline">通知設定を開く</button>
    </section>
  );
}
