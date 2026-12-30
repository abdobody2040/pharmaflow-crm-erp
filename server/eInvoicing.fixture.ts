import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

/** A throwaway company seal, and signatures made with OpenSSL instead of our own code. */
export function testSeal(registrationNumber: string) {
  const folder = mkdtempSync(path.join(tmpdir(), "seal-"));
  const file = (name: string) => path.join(folder, name);
  const openssl = (...args: string[]) =>
    execFileSync("openssl", args, { cwd: folder, stdio: "pipe" });
  openssl(
    ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"],
    ...["-keyout", "key.pem", "-out", "cert.pem", "-subj"],
    `/C=EG/O=Test Pharma/organizationIdentifier=VATEG-${registrationNumber}/CN=Test Seal`
  );
  openssl(
    ...["pkcs12", "-export", "-inkey", "key.pem", "-in", "cert.pem"],
    ...["-out", "seal.pfx", "-passout", "pass:test"]
  );
  return {
    pfx: file("seal.pfx"),
    sign(text: string, type = "1.2.840.113549.1.7.5") {
      writeFileSync(file("text"), text);
      openssl(
        ...["cms", "-sign", "-cades", "-md", "sha256", "-binary"],
        ...["-nosmimecap", "-econtent_type", type],
        ...["-signer", "cert.pem", "-inkey", "key.pem"],
        ...["-in", "text", "-outform", "DER", "-out", "signature"]
      );
      return readFileSync(file("signature")).toString("base64");
    },
    remove: () => rmSync(folder, { recursive: true }),
  };
}
