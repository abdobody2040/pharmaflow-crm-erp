import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "crypto";

const algorithm = "aes-256-gcm";

function key() {
  const secret = process.env.SECRETS_KEY;
  if (!secret) throw new Error("SECRETS_KEY is not set");
  return createHash("sha256").update(secret).digest();
}

/** Tied to its owner, so a value copied to another company's row cannot be read there. */
export function encryptSecret(value: string, owner: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(algorithm, key(), iv).setAAD(
    Buffer.from(owner)
  );
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function decryptSecret(stored: string, owner: string) {
  const bytes = Buffer.from(stored, "base64");
  const decipher = createDecipheriv(algorithm, key(), bytes.subarray(0, 12))
    .setAAD(Buffer.from(owner))
    .setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}
