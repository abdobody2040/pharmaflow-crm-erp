import { TRPCError } from "@trpc/server";

const WINDOW_MS = 15 * 60_000;
// Kept in memory, so the limits hold for one running copy of the server.
const attempts = new Map<string, { count: number; resetAt: number }>();

function add(key: string, max: number) {
  const now = Date.now();
  const saved = attempts.get(key);
  const entry =
    saved && saved.resetAt > now
      ? saved
      : { count: 0, resetAt: now + WINDOW_MS };
  if (entry.count >= max) return false;
  entry.count += 1;
  attempts.set(key, entry);
  if (attempts.size > 10_000)
    attempts.forEach((value, k) => {
      if (value.resetAt <= now) attempts.delete(k);
    });
  return true;
}

/** Counts one use of a sensitive action, and refuses it when a key has used up its 15 minutes. */
export function limitAttempts(limits: Record<string, number>) {
  for (const [key, max] of Object.entries(limits)) {
    if (add(key, max)) continue;
    console.warn(`[Auth] Too many attempts: ${key.split(":")[0]}`);
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many attempts. Try again in 15 minutes.",
    });
  }
}

/** Counts the attempt before the password is checked, so a batched request cannot outrun the limit. */
export function reserveLoginAttempt(ip: string, account: string) {
  const accountKey = `login-account:${account}`;
  const ipKey = `login-ip:${ip}`;
  limitAttempts({ [accountKey]: 10, [ipKey]: 30 });
  return function succeeded() {
    attempts.delete(accountKey);
    const entry = attempts.get(ipKey);
    if (entry) entry.count -= 1;
  };
}
