import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Keychain (iPhone) and Keystore (Android) storage for sign-in keys. The browser preview used
 * for testing has neither, so it falls back to ordinary storage; it is never shipped.
 */
const native = Platform.OS !== "web";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function secureGet<T>(key: string): Promise<T | null> {
  try {
    const raw = native ? await SecureStore.getItemAsync(key, options) : await AsyncStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch { return null; }
}
export async function secureSet(key: string, value: unknown): Promise<void> {
  const raw = JSON.stringify(value);
  if (native) await SecureStore.setItemAsync(key, raw, options); else await AsyncStorage.setItem(key, raw);
}
export async function secureDelete(key: string): Promise<void> {
  try { if (native) await SecureStore.deleteItemAsync(key, options); else await AsyncStorage.removeItem(key); } catch { /* nothing stored */ }
}

const INSTALLED = "kuula.installed";
/** iPhones keep keychain entries after an app is deleted; a fresh install must start signed out. */
export async function forgetPreviousInstall(keys: string[]): Promise<void> {
  if (!native || await AsyncStorage.getItem(INSTALLED).catch(() => "1")) return;
  await Promise.all(keys.map(secureDelete));
  await AsyncStorage.setItem(INSTALLED, "1").catch(() => undefined);
}
