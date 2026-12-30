import * as LocalAuthentication from "expo-local-authentication";
import { Platform } from "react-native";
import { tr } from "../i18n";
import { secureGet, secureSet } from "./secure";

export const PROFILE_KEY = "kuula.lock";
/** Kept in the keychain so the lock screen can greet and check the customer before anything loads. */
export interface LockProfile { userId: string; phone: string; firstName: string; biometric: boolean; hasPin: boolean }
export const readLock = () => secureGet<LockProfile>(PROFILE_KEY);
export const writeLock = (profile: LockProfile) => secureSet(PROFILE_KEY, profile);

/** What this phone calls its unlock method, or null when none is set up. */
export async function biometricName(): Promise<string | null> {
  if (Platform.OS === "web") return null;
  try {
    if (!await LocalAuthentication.hasHardwareAsync() || !await LocalAuthentication.isEnrolledAsync()) return null;
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    return Platform.OS === "ios" ? (face ? "Face ID" : "Touch ID") : "fingerprint or face unlock";
  } catch { return null; }
}
export async function askBiometric(): Promise<boolean> {
  try {
    // The phone's own passcode is not accepted: someone who knows it may not know the Kuula PIN.
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: tr("Unlock Kuula"), cancelLabel: tr("Use PIN instead"), disableDeviceFallback: true, fallbackLabel: "" });
    return result.success;
  } catch { return false; }
}
