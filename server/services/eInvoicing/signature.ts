import { createHash, verify, X509Certificate } from "crypto";

const oid = {
  signedData: "2a864886f70d010702",
  digestedData: "2a864886f70d010705",
  contentType: "2a864886f70d010903",
  messageDigest: "2a864886f70d010904",
  signingTime: "2a864886f70d010905",
  signingCertificateV2: "2a864886f70d010910022f",
  sha256: "608648016503040201",
};

type Node = { tag: number; raw: Buffer; body: Buffer };

/** Splits DER bytes into the values that follow each other in them. */
function read(bytes: Buffer): Node[] {
  const nodes: Node[] = [];
  let at = 0;
  while (at < bytes.length) {
    let length = bytes[at + 1];
    let start = at + 2;
    if (length > 0x80 && length <= 0x84) {
      const size = length - 0x80;
      length = bytes.readUIntBE(start, size);
      start += size;
    }
    const end = start + length;
    if (length === undefined || length === 0x80 || end > bytes.length)
      throw new Error("Unreadable signature");
    nodes.push({
      tag: bytes[at],
      raw: bytes.subarray(at, end),
      body: bytes.subarray(start, end),
    });
    at = end;
  }
  return nodes;
}
const sha256 = (value: Buffer | string) =>
  createHash("sha256").update(value).digest();

/**
 * Checks a CAdES-BES signature the way the tax authority describes it, before the document
 * is sent: over exactly this text, by the certificate inside it, for this taxpayer.
 */
export function checkSignature(
  signature: string,
  text: string,
  registrationNumber: string,
  now = new Date()
) {
  const refuse = (reason: string): never => {
    throw new Error(reason);
  };
  let parts;
  try {
    const [content] = read(Buffer.from(signature, "base64"));
    const [type, wrapped] = read(content.body);
    const [, , inner, certificates, ...rest] = read(read(wrapped.body)[0].body);
    const signers = read(rest[rest.length - 1].body);
    const [, , digest, signed, , value, ...unsigned] = read(signers[0].body);
    const attributes = new Map(
      read(signed.body).map(attribute => {
        const [name, values] = read(attribute.body);
        return [name.body.toString("hex"), read(values.body)[0]];
      })
    );
    parts = {
      type: type.body.toString("hex"),
      inner: read(inner.body),
      certificate: new X509Certificate(read(certificates.body)[0].raw),
      certificateCount: read(certificates.body).length,
      signerCount: signers.length,
      digest: read(digest.body)[0].body.toString("hex"),
      signed: signed.raw,
      value: value.body,
      unsigned: unsigned.length,
      attributes,
    };
  } catch {
    return refuse("The signature could not be read");
  }
  const { attributes, certificate } = parts;
  const attribute = (name: string) =>
    attributes.get(name)?.body ?? Buffer.alloc(0);
  if (
    parts.type !== oid.signedData ||
    parts.inner.length !== 1 ||
    parts.inner[0].body.toString("hex") !== oid.digestedData ||
    attribute(oid.contentType).toString("hex") !== oid.digestedData ||
    parts.digest !== oid.sha256 ||
    parts.signerCount !== 1 ||
    parts.certificateCount !== 1 ||
    parts.unsigned ||
    !attributes.has(oid.signingTime) ||
    !attribute(oid.signingCertificateV2).includes(sha256(certificate.raw))
  )
    refuse("The signature is not in the form the tax authority accepts");
  if (!attribute(oid.messageDigest).equals(sha256(text)))
    refuse("The signature belongs to another document");
  // The attributes are signed as a SET, but stored under another tag.
  const signedBytes = Buffer.from(parts.signed);
  signedBytes[0] = 0x31;
  if (!verify("sha256", signedBytes, certificate.publicKey, parts.value))
    refuse("The signature is not genuine");
  if (
    new Date(certificate.validFrom) > now ||
    new Date(certificate.validTo) < now
  )
    refuse("The signing certificate has expired or is not valid yet");
  const owner = /VATEG-(\d+)/.exec(certificate.subject)?.[1];
  if (owner && owner !== registrationNumber)
    refuse("The signing certificate belongs to another taxpayer");
}
