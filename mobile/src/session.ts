import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

const key = "pharmaflow-mobile-session";
const tokenKey = "pharmaflow-mobile-access-token";
// Location updates arrive while the screen is locked, so the token must stay readable after the first unlock.
const secure = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
export type MobileSession = { shiftId: string; accessToken: string; apiBaseUrl: string; plannedStops: Array<{ latitude: number; longitude: number; accountName: string; accountId?: string; plannedVisitId?: string; sequence: number }> };

export async function readMobileSession(): Promise<MobileSession | null> {
  const stored = await AsyncStorage.getItem(key); const accessToken = await SecureStore.getItemAsync(tokenKey, secure);
  if (!stored || !accessToken) return null;
  try { return { ...(JSON.parse(stored) as Omit<MobileSession, "accessToken">), accessToken }; } catch { return null; }
}

/** The access token goes to the system's encrypted storage; the rest is not secret. */
export async function writeMobileSession({ accessToken, ...session }: MobileSession) {
  await SecureStore.setItemAsync(tokenKey, accessToken, secure);
  await AsyncStorage.setItem(key, JSON.stringify(session));
}

export async function clearMobileSession() {
  await SecureStore.deleteItemAsync(tokenKey, secure);
  await AsyncStorage.removeItem(key);
}
