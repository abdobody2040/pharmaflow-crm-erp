import { execFile, execFileSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";
import { expect, it } from "vitest";
import { checkSignature } from "./services/eInvoicing/signature";

const text = '"ISSUER""NAME""شركة الاختبار"';
const id = "00000000-0000-4000-8000-000000000001";

/**
 * Customers run the program with the PowerShell that comes with Windows, which signs with
 * older code than the version in the browser tests.
 */
it.runIf(process.platform === "win32")(
  "the signing program works in Windows PowerShell",
  async () => {
    const folder = mkdtempSync(path.join(tmpdir(), "signer-"));
    const settings = path.join(folder, "signer.json");
    let problem: string | null = "Nothing was received";
    let key = "";
    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      key = request.headers.authorization ?? "";
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.method === "GET")
        return response.end(
          JSON.stringify({ documents: [{ id, number: "1", text }] })
        );
      try {
        const sent = JSON.parse(body);
        expect(sent.id).toBe(id);
        checkSignature(sent.signature, text, "123456789");
        problem = null;
      } catch (error) {
        problem = (error as Error).message;
      }
      return response.end('{"ok":true}');
    });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const setup = `
      $seal = New-SelfSignedCertificate -Subject 'CN=Test Seal, OID.2.5.4.97=VATEG-123456789' -CertStoreLocation Cert:\\CurrentUser\\My -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256
      @{ server = 'http://127.0.0.1:${port}'; seal = $seal.Thumbprint
         key = ConvertFrom-SecureString (ConvertTo-SecureString 'the-key' -AsPlainText -Force) } | ConvertTo-Json`;
    // Started from PowerShell 7, Windows PowerShell would inherit modules it cannot load.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => name.toLowerCase() !== "psmodulepath"
      )
    );
    writeFileSync(
      settings,
      execFileSync("powershell", ["-NoProfile", "-Command", setup], { env })
    );
    try {
      const { stdout } = await promisify(execFile)(
        "powershell",
        [
          ...["-NoProfile", "-ExecutionPolicy", "Bypass"],
          ...["-File", path.resolve("client/public/PharmaFlow-Signer.ps1")],
          ...["-Once", "-SettingsPath", settings],
        ],
        { env }
      );
      expect(problem).toBeNull();
      expect(key).toBe("Bearer the-key");
      expect(stdout).toContain("1 signed");
    } finally {
      server.close();
      rmSync(folder, { recursive: true });
    }
  },
  120_000
);
