import { signOutFirebase } from "./firebase";
import { clearBatteryPushBinding } from "../batteryPushState";
import { unsubscribeBatteryBrowser } from "../batteryPush";

export { getFirebaseIdToken as getValidIdToken, type SignedInUser } from "./firebase";

export function signOut(): void {
  void clearBatteryPushBinding().then(async (cleared) => {
    if (cleared) await unsubscribeBatteryBrowser();
  }).catch(() => console.error("端末のプッシュ通知登録を消去できませんでした。"));
  signOutFirebase();
}
