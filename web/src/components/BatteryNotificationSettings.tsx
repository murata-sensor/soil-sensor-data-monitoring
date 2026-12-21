import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  isSoilCondition, loadBatteryNotifications, saveBatteryNotification, soilConditions,
  type BatteryRule, type BatteryUnit, type SoilCondition,
} from "../api/batteryNotifications";
import type { SignedInUser } from "../auth/google";
import { deviceDisplayName } from "../settings";
import type { SourceRow } from "../types";
import { BatteryPushControls } from "./BatteryPushControls";

interface Props {
  source: SourceRow;
  user: SignedInUser;
  monitoringAvailable: boolean;
  deviceNames?: Record<string, string>;
  onSaved: () => void;
  onClose: () => void;
}

function thresholdInput(rule: BatteryRule | null | undefined, unit: BatteryUnit, suggested: number | null): string {
  return String(rule?.unit === unit ? rule.threshold : suggested ?? "");
}

function displayTime(timestamp: string): string {
  return new Date(timestamp).toLocaleString("ja-JP");
}

export function BatteryNotificationSettings({ source, user, monitoringAvailable, deviceNames, onSaved, onClose }: Props) {
  const [loadedData, setData] = useState<Awaited<ReturnType<typeof loadBatteryNotifications>> | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [condition, setCondition] = useState<SoilCondition>();
  const [conditions, setConditions] = useState<SoilCondition[]>();
  const [threshold, setThreshold] = useState("");
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ type: "error" | "success"; text: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { sourceId } = source;
  const { idToken } = user;
  const data = monitoringAvailable ? loadedData : null;
  const device = data?.devices.find((entry) => entry.deviceId === deviceId);
  const allDevices = deviceId === "";
  const defaultRule = data?.defaultRule;
  const subscription = device?.subscription;
  const effectiveRule = subscription ?? defaultRule;
  const delivery = subscription ?? device?.inheritedDelivery;
  const canEdit = allDevices ? defaultRule !== undefined : !!device;
  const label = condition ? soilConditions[condition].metric : data?.unit === "%" ? "電池残量" : "電池電圧";
  const above = condition && soilConditions[condition].limit === "上限";

  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    setData(null);
    setNotice(null);
    if (!monitoringAvailable) return;
    const controller = new AbortController();
    void loadBatteryNotifications(sourceId, idToken, controller.signal, condition).then((result) => {
      if (controller.signal.aborted) return;
      setData(result);
      setConditions(result.conditions);
      const firstDevice = result.defaultRule === undefined ? result.devices[0] : undefined;
      setDeviceId(firstDevice?.deviceId ?? "");
      setThreshold(thresholdInput(firstDevice?.subscription ?? result.defaultRule, result.unit, result.suggestedThreshold));
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setNotice({ type: "error", text: error instanceof Error ? error.message : "通知設定を読み込めませんでした。" });
      }
    });
    return () => controller.abort();
  }, [sourceId, idToken, retry, monitoringAvailable, condition]);

  const run = async (action: () => Promise<void>, success: string) => {
    setPending(true);
    setNotice(null);
    try {
      await action();
      setNotice({ type: "success", text: success });
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : "通知設定の操作に失敗しました。" });
    } finally {
      setPending(false);
    }
  };

  const save = async (value: number | null) => {
    if (!canEdit || !data) return;
    await run(async () => {
      const saved = await saveBatteryNotification(sourceId, idToken, allDevices ? null : deviceId, data.unit, value, condition);
      setData((current) => {
        if (!current) return current;
        if (allDevices) {
          const ruleChanged = current.defaultRule?.threshold !== saved?.threshold || current.defaultRule?.unit !== saved?.unit;
          return {
            ...current, defaultRule: saved,
            devices: ruleChanged ? current.devices.map((item) => ({ ...item, inheritedDelivery: undefined })) : current.devices,
          };
        }
        return {
          ...current,
          devices: current.devices.map((item) => item.deviceId === deviceId
            ? { ...item, subscription: saved, inheritedDelivery: undefined } : item),
        };
      });
      setThreshold(thresholdInput(allDevices ? saved : saved ?? defaultRule, data.unit, data.suggestedThreshold));
      onSaved();
    }, value !== null ? allDevices ? "共通のしきい値を保存しました。" : "しきい値を保存しました。"
      : allDevices ? "共通の警告条件を解除しました。個別設定は残ります。"
        : defaultRule?.unit === data.unit ? "個別設定を解除し、共通の警告条件に戻しました。"
          : "この機器の警告条件を解除しました。");
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = Number(threshold);
    if (!threshold.trim() || !Number.isFinite(value)
        || (condition && !condition.startsWith("temperature-") ? value < 0 : !condition && value <= 0)
        || (data?.unit === "%" && value > 100)) {
      setNotice({ type: "error", text: "有効なしきい値を入力してください。" });
      return;
    }
    void save(value);
  };

  return (
    <section id="battery-notification-settings" aria-labelledby="battery-notification-heading"
      className="m-4 rounded-lg border border-slate-200 bg-white p-4 text-slate-800 shadow-sm print:hidden">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id="battery-notification-heading" ref={heading} tabIndex={-1} className="font-semibold">
          {conditions?.length ? "測定値の通知設定" : "バッテリー通知設定"}：{source.displayName}
        </h2>
        <button type="button" className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={onClose}>閉じる</button>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        しきい値を{above ? "上回った" : "下回った"}機器をダッシュボードに表示します。Web プッシュは有効にした端末にのみ届きます。
        {source.schemaType === "remote-ftp" ? "FTP データの取り込み後、定期チェックで判定します。" : "受信済みのデータを定期チェックで判定します。"}
      </p>
      {monitoringAvailable && !!conditions?.length && (
        <label className="mt-3 block text-sm">
          通知条件
          <select className="ml-2 rounded border border-slate-300 px-2 py-1" value={condition ?? ""}
            disabled={pending} onChange={(event) => {
              const next = event.target.value;
              setData(null);
              setCondition(isSoilCondition(next) ? next : undefined);
            }}>
            <option value="">バッテリー（下限）</option>
            {conditions.map((item) => (
              <option key={item} value={item}>{soilConditions[item].metric}（{soilConditions[item].limit}）</option>
            ))}
          </select>
        </label>
      )}
      {data && canEdit && (
        <form className="mt-3 space-y-3" onSubmit={submit}>
          <label className="block text-sm">
            対象機器
            <select className="ml-2 max-w-full rounded border border-slate-300 px-2 py-1"
              value={deviceId} disabled={pending} onChange={(event) => {
                const id = event.target.value;
                setDeviceId(id);
                const rule = data.devices.find((entry) => entry.deviceId === id)?.subscription ?? defaultRule;
                setThreshold(thresholdInput(rule, data.unit, data.suggestedThreshold));
                setNotice(null);
              }}>
              {defaultRule !== undefined && <option value="">このデータソースの全機器</option>}
              {data.devices.map(({ deviceId: id }) => {
                const name = deviceDisplayName(id, deviceNames);
                return <option key={id} value={id}>{name === id ? id : `${name} (${id})`}</option>;
              })}
            </select>
          </label>
          <p className="text-sm">
            警告条件：{effectiveRule ? effectiveRule.unit !== data.unit ? "再設定が必要"
              : allDevices ? "共通設定あり" : subscription ? "個別設定を使用中" : "共通設定を使用中" : "未設定"}
          </p>
          {allDevices && (
            <p className="text-sm text-slate-600">
              今後追加・交換する機器にも適用します。個別のしきい値がある機器には、個別設定を優先します。
            </p>
          )}
          {device && (
            <p className="text-sm text-slate-600">
              最新の{label}：{device.value === null ? "測定値なし" : `${device.value} ${data.unit}`}
              {device.measuredAt && `（${displayTime(device.measuredAt)}）`}
            </p>
          )}
          <label className="block text-sm">
            通知しきい値 ({data.unit})
            <input className="ml-2 w-24 rounded border border-slate-300 px-2 py-1" type="number" step="any"
              max={data.unit === "%" ? 100 : undefined} required value={threshold} disabled={pending}
              onChange={(event) => setThreshold(event.target.value)} />
          </label>
          {!condition && data.suggestedThreshold === null && (
            <p className="text-xs text-slate-600">機器の電源仕様に合わせて電圧を入力してください。残量％への換算は行いません。</p>
          )}
          {!data.available && <p role="status" className="text-sm text-amber-800">このデータソースに対象の測定列がありません。</p>}
          {effectiveRule && effectiveRule.unit !== data.unit && (
            <p className="text-sm text-amber-800">測定の単位が変わりました。通知を再開するにはしきい値を保存し直してください。</p>
          )}
          {!allDevices && (
            <p className="text-sm">
              {delivery?.lastSentAt ? `前回の Web プッシュ送信：${displayTime(delivery.lastSentAt)}` : "Web プッシュの送信履歴はありません。"}
              {delivery?.failed && " 最新の通知を送信できませんでした。次回のチェック時に再判定します。"}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={pending || !data.available || (!allDevices && !device?.measuredAt)}
              className="rounded bg-sky-700 px-3 py-1.5 text-sm text-white disabled:opacity-50">
              {allDevices ? "共通のしきい値を保存" : "しきい値を保存"}
            </button>
            {(allDevices ? defaultRule : subscription) && (
              <button type="button" disabled={pending} onClick={() => void save(null)}
                className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50">
                {allDevices ? "共通の警告条件を解除" : defaultRule?.unit === data.unit ? "共通設定に戻す" : "警告条件を解除"}
              </button>
            )}
          </div>
        </form>
      )}
      {!monitoringAvailable && (
        <p role="status" className="mt-3 text-sm text-amber-800">
          接続先の閲覧 Proxy はバッテリー通知に対応していません。
          閲覧用 GAS を新バージョンでデプロイしてから、ページを再読み込みしてください。
        </p>
      )}
      {monitoringAvailable && !data && !notice && <p role="status" className="mt-3 text-sm">通知設定を読み込み中…</p>}
      {data?.defaultRule !== undefined && !data.devices.length && (
        <p className="mt-3 text-sm">機器の測定記録はまだありません。データが届いたら共通設定で判定します。</p>
      )}
      {data?.defaultRule === undefined && data && (
        <p className="mt-3 text-sm text-amber-800">共通設定を使うには、閲覧用 GAS を更新してからページを再読み込みしてください。</p>
      )}
      {monitoringAvailable && notice && <p role={notice.type === "error" ? "alert" : "status"}
        className={`mt-3 text-sm ${notice.type === "error" ? "text-rose-700" : "text-emerald-800"}`}>{notice.text}</p>}
      {monitoringAvailable && !data && notice && (
        <button type="button" className="mt-2 text-sm text-sky-800 underline" onClick={() => setRetry((count) => count + 1)}>再試行</button>
      )}
      {data && <BatteryPushControls sourceId={sourceId} user={user} available={data.pushAvailable} />}
    </section>
  );
}
