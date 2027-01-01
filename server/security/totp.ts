import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;

/** 32 letters of base32, which is 160 random bits, the form every authenticator app reads. */
export const newTotpSecret = () =>
  Array.from(randomBytes(32), byte => alphabet[byte % 32]).join("");

function decodeBase32(text: string) {
  let bits = "";
  for (const letter of text)
    bits += alphabet.indexOf(letter).toString(2).padStart(5, "0");
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map(byte => parseInt(byte, 2)));
}

/** RFC 6238 with SHA-1, 30 seconds and 6 digits: the only settings every app supports. */
export function totpCode(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", decodeBase32(secret)).update(counter).digest();
  const offset = hash[hash.length - 1]! & 15;
  const number = hash.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

/**
 * The step a code belongs to, or null. One step either way covers a phone whose clock is
 * slightly off, and steps up to `lastStep` were used already.
 */
export function matchTotp(
  secret: string,
  code: string,
  lastStep: number,
  now = Date.now()
) {
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  for (const step of [current, current - 1, current + 1])
    if (
      step > lastStep &&
      timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))
    )
      return step;
  return null;
}
