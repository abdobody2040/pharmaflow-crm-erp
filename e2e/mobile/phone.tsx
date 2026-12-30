/** Browser stand-ins for the phone modules the mobile app uses. SQLite is a real one, in the test process. */
import type { ReactNode } from "react";
import { View } from "react-native-web";

export * from "react-native-web";

type AlertButton = { text: string; style?: string; onPress?: () => void };
export const Alert = {
  alert(title: string, message = "", buttons: AlertButton[] = []) {
    const action = buttons.find(button => button.style !== "cancel");
    if (window.confirm(`${title}\n${message}`)) action?.onPress?.();
  },
};

// react-native-safe-area-context
export const SafeAreaProvider = ({ children }: { children: ReactNode }) =>
  children;
export const SafeAreaView = View;

// expo-crypto
export const randomUUID = () => crypto.randomUUID();

// expo-secure-store and async-storage
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 0;
export const getItemAsync = async (key: string) => localStorage.getItem(key);
export const setItemAsync = async (key: string, value: string) =>
  localStorage.setItem(key, value);
export const deleteItemAsync = async (key: string) =>
  localStorage.removeItem(key);
export default {
  getItem: getItemAsync,
  setItem: setItemAsync,
  removeItem: deleteItemAsync,
};

// expo-network
export function addNetworkStateListener(
  listener: (state: { isInternetReachable: boolean }) => void
) {
  const online = () => listener({ isInternetReachable: true });
  window.addEventListener("phone-online", online);
  return { remove: () => window.removeEventListener("phone-online", online) };
}

// expo-location and expo-task-manager
type Task = (event: { data: unknown; error: null }) => Promise<void>;
let task: Task | null = null;
let tracking = false;
export const defineTask = (_name: string, work: Task) => {
  task = work;
};
export const Accuracy = { Balanced: 3 };
const granted = async () => ({ status: "granted" });
export const requestForegroundPermissionsAsync = granted;
export const requestBackgroundPermissionsAsync = granted;
export const startLocationUpdatesAsync = async () => {
  tracking = true;
};
export const stopLocationUpdatesAsync = async () => {
  tracking = false;
};
export const hasStartedLocationUpdatesAsync = async () => tracking;
Object.assign(window, {
  /** Resolves to whether the app was listening. */
  async phoneMoved(latitude: number, longitude: number) {
    if (!tracking || !task) return false;
    const coords = { latitude, longitude, accuracy: 10 };
    const locations = [{ coords, timestamp: Date.now() }];
    await task({ data: { locations }, error: null });
    return true;
  },
});

// expo-sqlite
function sqlite(kind: "exec" | "all" | "run", sql: string, values: unknown[]) {
  const request = new XMLHttpRequest();
  request.open("POST", "/sqlite", false);
  request.send(JSON.stringify({ kind, sql, values }));
  if (request.status !== 200) throw new Error(request.responseText);
  return JSON.parse(request.responseText);
}
export const openDatabaseSync = () => ({
  execSync: (sql: string) => sqlite("exec", sql, []),
  runSync: (sql: string, ...values: unknown[]) => sqlite("run", sql, values),
  getAllSync: (sql: string, ...values: unknown[]) => sqlite("all", sql, values),
  getFirstSync: (sql: string, ...values: unknown[]) =>
    sqlite("all", sql, values)[0] ?? null,
});
