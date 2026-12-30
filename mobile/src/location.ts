import { randomUUID } from "expo-crypto";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { startShift } from "./api";
import { enqueue, isWaiting } from "./offline";
import {
  clearShift,
  ownerOf,
  readAccount,
  readShift,
  writeShift,
  type Account,
  type Shift,
} from "./session";
import { sync } from "./sync";
import { ApiError } from "./transport";

const TASK = "pharmaflow-active-shift-location";
const FAR = 60;
const NEAR = 15;
let cadence = FAR;

function metresBetween(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number }
) {
  const rad = (n: number) => (n * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

const track = (seconds: number) =>
  Location.startLocationUpdatesAsync(TASK, {
    accuracy: Location.Accuracy.Balanced,
    timeInterval: seconds * 1000,
    distanceInterval: 0,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: "PharmaFlow shift tracking active",
      notificationBody: `Location reporting every ${seconds} seconds while your shift is active.`,
    },
  });

TaskManager.defineTask(TASK, async ({ data, error }) => {
  if (error || !data) return;
  const [account, shift] = [await readAccount(), await readShift()];
  if (!account || !shift) return;
  let near = false;
  for (const { coords, timestamp } of (
    data as { locations: Location.LocationObject[] }
  ).locations) {
    near = shift.plannedStops.some(stop => metresBetween(coords, stop) <= 200);
    // Every point goes through the queue, so points arrive in the order they were taken.
    enqueue(ownerOf(account), "location", randomUUID(), {
      shiftId: shift.shiftId,
      latitude: coords.latitude.toFixed(7),
      longitude: coords.longitude.toFixed(7),
      accuracyMeters: Math.round(coords.accuracy ?? 0),
      nearPlannedStop: near,
      capturedAt: new Date(timestamp).toISOString(),
    });
  }
  const wanted = near ? NEAR : FAR;
  if (wanted !== cadence) {
    cadence = wanted;
    await track(wanted);
  }
  await sync();
});

async function locationAllowed() {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (foreground.status !== "granted") return false;
  const background = await Location.requestBackgroundPermissionsAsync();
  return background.status === "granted";
}

/** Null when the representative did not allow location. */
export async function beginShift(account: Account): Promise<Shift | null> {
  if (!(await locationAllowed())) return null;
  // The server must hear that the last shift ended, or it would continue that one.
  await sync();
  if (isWaiting(ownerOf(account), "shift_stop"))
    throw new ApiError("The server could not be reached.", 0);
  const shift = await startShift(account);
  await writeShift(shift);
  cadence = FAR;
  await track(FAR);
  return shift;
}

/** Tracking ends at once, with or without a connection; the server is told when it can be. */
export async function endShift(account: Account) {
  if (await Location.hasStartedLocationUpdatesAsync(TASK))
    await Location.stopLocationUpdatesAsync(TASK);
  const shift = await readShift();
  await clearShift();
  if (shift)
    enqueue(ownerOf(account), "shift_stop", randomUUID(), {
      shiftId: shift.shiftId,
      endedAt: new Date().toISOString(),
    });
}
