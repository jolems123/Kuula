import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { tr } from "../i18n";
import { api } from "./api";

export type PushState = "on" | "off" | "blocked" | "unavailable";
const supported = Platform.OS !== "web";

if (supported) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}
export async function pushState(): Promise<PushState> {
  if (!supported || !Device.isDevice || (Platform.OS === "android" && !Constants.expoConfig?.extra?.pushReady)) return "unavailable";
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  return granted ? "on" : canAskAgain ? "off" : "blocked";
}
/** Gives the server this phone's address for alerts. Never blocks or breaks the app when it fails. */
export async function registerForPush(ask: boolean): Promise<PushState> {
  try {
    let state = await pushState();
    if (state === "off" && ask) state = (await Notifications.requestPermissionsAsync()).granted ? "on" : await pushState();
    if (state !== "on") return state;
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", { name: tr("Loan and account alerts"), importance: Notifications.AndroidImportance.HIGH, lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE });
    }
    const token = await Notifications.getDevicePushTokenAsync();
    await api.registerDevice(String(token.data), Platform.OS);
    return state;
  } catch { return "unavailable"; }
}
/** Runs when the customer taps an alert, including one that opened the app. */
export function onPushOpened(listener: () => void): () => void {
  if (!supported) return () => undefined;
  if (Notifications.getLastNotificationResponse()) { listener(); Notifications.clearLastNotificationResponse(); }
  const subscription = Notifications.addNotificationResponseReceivedListener(listener);
  return () => subscription.remove();
}
