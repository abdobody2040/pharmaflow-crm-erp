import { createHash } from "crypto";

/** Keys are long and random, so a plain hash is enough to store them safely. */
export const apiKeyHash = (key: string) =>
  createHash("sha256").update(key).digest("hex");
