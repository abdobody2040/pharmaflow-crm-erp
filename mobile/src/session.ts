import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

const accountKey = "pharmaflow-mobile-account";
const shiftKey = "pharmaflow-mobile-shift";
const tokenKey = "pharmaflow-mobile-access-token";
// Location updates arrive while the screen is locked, so the token must stay readable after the first unlock.
const secure = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** Kept between launches, so the app opens without a connection. */
export type Account = {
  apiBaseUrl: string;
  accessToken: string;
  tenantSlug: string;
  user: { id: number; name: string | null; email: string | null; role: string };
  features: string[];
};
export type Stop = {
  latitude: number;
  longitude: number;
  accountName: string;
  accountId?: string;
  plannedVisitId?: string;
  sequence: number;
};
export type Shift = { shiftId: string; plannedStops: Stop[] };

/** Everything stored on the phone belongs to one person on one server. */
export const ownerOf = (account: Pick<Account, "apiBaseUrl" | "user">) =>
  `${account.apiBaseUrl}|${account.user.id}`;

async function readJson<T>(key: string): Promise<T | null> {
  try {
    return JSON.parse((await AsyncStorage.getItem(key)) ?? "null") as T | null;
  } catch {
    return null;
  }
}

export async function readAccount(): Promise<Account | null> {
  const stored = await readJson<Omit<Account, "accessToken">>(accountKey);
  const accessToken = await SecureStore.getItemAsync(tokenKey, secure);
  return stored && accessToken ? { ...stored, accessToken } : null;
}

/** The access token goes to the system's encrypted storage; the rest is not secret. */
export async function writeAccount({ accessToken, ...account }: Account) {
  await SecureStore.setItemAsync(tokenKey, accessToken, secure);
  await AsyncStorage.setItem(accountKey, JSON.stringify(account));
}

export async function clearAccount() {
  await SecureStore.deleteItemAsync(tokenKey, secure);
  await AsyncStorage.removeItem(accountKey);
}

export const readShift = () => readJson<Shift>(shiftKey);
export const writeShift = (shift: Shift) =>
  AsyncStorage.setItem(shiftKey, JSON.stringify(shift));
export const clearShift = () => AsyncStorage.removeItem(shiftKey);
