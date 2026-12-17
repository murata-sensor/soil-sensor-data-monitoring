import { useEffect, useState } from "react";
import { registerBatteryPush, sendBatteryTestPush, unregisterBatteryPush } from "../api/batteryNotifications";
import type { SignedInUser } from "../auth/google";
import {
  batteryPushConfigured, clearBatteryPushBinding, readBatteryPushBinding, saveBatteryPushBinding,
  type BatteryPushBinding,
} from "../batteryPushState";
import { canUseBatteryPush, requestBatteryPushRegistration, unsubscribeBatteryBrowser } from "../batteryPush";
import { useApp } from "../store";

interface Props {
  sourceId: string;
  user: SignedInUser;
  available: boolean;
}

export function BatteryPushControls({ sourceId, user, available }: Props) {
  const { idToken } = user;
  const email = user.email.trim().toLowerCase();
  const [binding, setBinding] = useState<BatteryPushBinding | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ failed: boolean; message: string } | null>(null);
  const supported = canUseBatteryPush();
  const permission = supported ? Notification.permission : null;
  const granted = permission === "granted";

  useEffect(() => {
    let active = true;
    void readBatteryPushBinding().then((saved) => {
      if (active) setBinding(saved?.email === email ? saved : null);
    }).catch(() => {
      if (active) setNotice({ failed: true, message: "端末の通知設定を読み込めませんでした。" });
    });
    return () => { active = false; };
  }, [email]);

  const run = async (action: () => Promise<void>, message: string) => {
    setPending(true);
    setNotice(null);
    try {
      await action();
      setNotice({ failed: false, message });
    } catch (error) {
      setNotice({ failed: true, message: error instanceof Error ? error.message : "通知の操作に失敗しました。" });
    } finally {
      setPending(false);
    }
  };

  const enable = () => void run(async () => {
    const installationId = await requestBatteryPushRegistration();
    const browserId = binding?.browserId ?? crypto.randomUUID();
    await registerBatteryPush(sourceId, idToken, browserId, installationId);
    const currentEmail = () => useApp.getState().user?.email.trim().toLowerCase();
    if (currentEmail() !== email) throw new Error("ログイン状態が変わりました。");
    const next = { email, browserId };
    await saveBatteryPushBinding(next);
    if (currentEmail() !== email) {
      await clearBatteryPushBinding();
      throw new Error("ログイン状態が変わりました。");
    }
    setBinding(next);
  }, "この端末の Web プッシュ通知を有効にしました。");

  const disable = (browserId: string) => void run(async () => {
    await clearBatteryPushBinding();
    setBinding(null);
    await Promise.all([unregisterBatteryPush(sourceId, idToken, browserId), unsubscribeBatteryBrowser()]);
  }, "この端末の通知を停止しました。機器の警告条件は残ります。");

  return (
    <div className="mt-4 border-t border-slate-200 pt-3">
      <h3 className="text-sm font-semibold">この端末への Web プッシュ</h3>
      <p className="mt-1 text-sm text-slate-600">
        通知を許可した端末にのみ届きます。メールは送信しません。共有端末では有効にしないでください。
      </p>
      {!available && (
        <p className="mt-1 text-sm text-slate-600">閲覧用 GAS で Web プッシュ配信が有効になっていません。警告は画面で確認できます。</p>
      )}
      {!batteryPushConfigured && (
        <p className="mt-1 text-sm text-slate-600">このサイトの Web プッシュ用 Firebase 設定が不足しています。警告は画面で確認できます。</p>
      )}
      {available && batteryPushConfigured && !supported && (
        <p className="mt-1 text-sm text-slate-600">
          このブラウザーでは Web プッシュを利用できません。iPhone・iPad ではホーム画面に追加して開き直してください。
        </p>
      )}
      {available && permission === "denied" && (
        <p className="mt-1 text-sm text-amber-800">
          このブラウザーでは通知がブロックされています。サイトの通知を許可するか、別のブラウザーで開き直してください。
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {available && supported && permission !== "denied" && (
          <button type="button" disabled={pending} onClick={enable}
            className="rounded bg-sky-700 px-3 py-1.5 text-sm text-white disabled:opacity-50">
            {binding && granted ? "この端末を再登録" : "この端末にプッシュ通知を送る"}
          </button>
        )}
        {binding && (
          <>
            <button type="button" disabled={pending} onClick={() => disable(binding.browserId)}
              className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50">
              この端末の通知を停止
            </button>
            {available && granted && (
              <button type="button" disabled={pending}
                onClick={() => void run(() => sendBatteryTestPush(sourceId, idToken, binding.browserId),
                  "テスト通知を送信しました。端末に表示されるかご確認ください。")}
                className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50">
                テスト通知を送る
              </button>
            )}
          </>
        )}
      </div>
      {notice && <p role={notice.failed ? "alert" : "status"}
        className={`mt-2 text-sm ${notice.failed ? "text-rose-700" : "text-emerald-800"}`}>{notice.message}</p>}
    </div>
  );
}
