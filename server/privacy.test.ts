import { describe, expect, it, vi } from "vitest";
import { addWorkingDays } from "../shared/privacy";
import { twoStepRequired } from "../shared/twoStep";
import { matchTotp, newTotpSecret, totpCode } from "./security/totp";
import { dispatchCampaignDelivery } from "./services/campaignDelivery";
import { hashAddress, withLegalFooter } from "./services/messageConsent";

describe("two-step sign-in codes", () => {
  // The secret "12345678901234567890" and the times from RFC 6238, appendix B.
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

  it("matches the published test values", () => {
    for (const [seconds, code] of [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
    ] as const)
      expect(totpCode(secret, Math.floor(seconds / 30))).toBe(code);
  });

  it("accepts a slightly wrong clock, but no old code and no code twice", () => {
    const now = 2_000_000_010_000;
    const step = Math.floor(now / 30_000);
    expect(matchTotp(secret, totpCode(secret, step), 0, now)).toBe(step);
    expect(matchTotp(secret, totpCode(secret, step - 1), 0, now)).toBe(step - 1);
    expect(matchTotp(secret, totpCode(secret, step - 2), 0, now)).toBeNull();
    expect(matchTotp(secret, totpCode(secret, step), step, now)).toBeNull();
  });

  it("makes a new secret each time", () => {
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
    expect(newTotpSecret()).not.toBe(newTotpSecret());
  });

  it("is asked of the people the company's rule covers", () => {
    expect(twoStepRequired("managers", "rep")).toBe(false);
    expect(twoStepRequired("managers", "hr")).toBe(true);
    expect(twoStepRequired("everyone", "rep")).toBe(true);
    expect(twoStepRequired("optional", "admin")).toBe(false);
    expect(twoStepRequired(undefined, "admin")).toBe(false);
  });
});

describe("message consent", () => {
  it("knows one phone number however it is written", () => {
    const hashes = ["0100 123 4567", "+20 100-123-4567", "00201001234567", "٠١٠٠١٢٣٤٥٦٧"].map(
      phone => hashAddress("t", "sms", phone)
    );
    expect(new Set(hashes).size).toBe(1);
    expect(hashAddress("t", "sms", "01001234568")).not.toBe(hashes[0]);
    expect(hashAddress("t", "email", " Dr@Example.com")).toBe(
      hashAddress("t", "email", "dr@example.com")
    );
    expect(hashAddress("other", "sms", "01001234567")).not.toBe(hashes[0]);
  });

  it("puts the sender, the purpose and the way out in each message", () => {
    const sender = { senderName: "Alpha", contactAddress: "info@alpha.example" };
    for (const channel of ["email", "sms"] as const) {
      const text = withLegalFooter(channel, "Hello", sender, "https://x/u/1");
      for (const part of ["Hello", "Alpha", "info@alpha.example", "تسويقية", "https://x/u/1"])
        expect(text).toContain(part);
    }
  });

  it("gives mail programs and WhatsApp their own way out", async () => {
    vi.stubEnv("MARKETING_EMAIL_WEBHOOK_URL", "https://gateway.test/mail");
    vi.stubEnv("MARKETING_EMAIL_WEBHOOK_TOKEN", "live");
    vi.stubEnv("WHATSAPP_CLOUD_ACCESS_TOKEN", "live");
    vi.stubEnv("WHATSAPP_CLOUD_PHONE_NUMBER_ID", "1");
    vi.stubEnv("WHATSAPP_CLOUD_API_VERSION", "v1");
    const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
    vi.stubGlobal("fetch", send);
    const message = {
      campaignId: "c", deliveryId: "d", recipient: "r", messageBody: "m",
      whatsappTemplateName: "news", optOutToken: "tok", optOutUrl: "https://crm.test/unsubscribe/tok",
    };
    await dispatchCampaignDelivery("email", message);
    await dispatchCampaignDelivery("whatsapp", message);
    const bodies = send.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
    expect(bodies[0].headers["List-Unsubscribe"]).toBe("<https://crm.test/api/unsubscribe/tok>");
    expect(JSON.stringify(bodies[1].template.components)).toContain('"tok"');
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});

describe("legal periods", () => {
  it("skips Friday and Saturday", () => {
    // 2026-12-30 is a Wednesday.
    expect(addWorkingDays("2026-12-30", 1)).toBe("2026-12-31");
    expect(addWorkingDays("2026-12-30", 6)).toBe("2027-01-07");
    expect(addWorkingDays("2027-01-01", 1)).toBe("2027-01-03");
  });
});
