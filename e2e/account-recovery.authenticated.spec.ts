import { expect, test } from "./auth.fixture";
import { openMailbox } from "../security/mailbox.mjs";

test("a confirmed email resets a forgotten password, and page scripts never see the session", async ({
  authenticatedPage: page,
  identity,
  context,
}) => {
  const mailbox = await openMailbox(3225);
  try {
    await page.goto("/settings");
    expect(
      await page.evaluate(
        () =>
          document.cookie + JSON.stringify([{ ...localStorage }, { ...sessionStorage }])
      )
    ).not.toMatch(/eyJ/);
    const session = (await context.cookies()).find(
      cookie => cookie.name === "pharmaflow_session"
    );
    expect(session).toMatchObject({ httpOnly: true, sameSite: "Strict" });

    await page
      .getByRole("button", { name: "Send the confirmation link" })
      .click();
    await page.goto(`/verify-email#${await mailbox.linkToken(0)}`);
    await page.getByRole("button", { name: "Confirm this email" }).click();
    await expect(page.getByText("Your email is confirmed.").first()).toBeVisible();

    await context.clearCookies();
    await page.goto("/");
    await page.getByLabel("Tenant slug").fill(identity.tenantSlug);
    await page.getByLabel("Email address").fill(identity.email);
    await page.getByRole("button", { name: "Forgot your password?" }).click();
    const password = "Another-Long-Pass-2026";
    await page.goto(`/reset-password#${await mailbox.linkToken(1)}`);
    await page.getByLabel("New password (14").fill(password);
    await page.getByLabel("Repeat the new password").fill(password);
    await page.getByRole("button", { name: "Save the new password" }).click();

    await page.getByLabel("Tenant slug").fill(identity.tenantSlug);
    await page.getByLabel("Email address").fill(identity.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in securely" }).click();
    await expect(page.getByLabel("Tenant slug")).toHaveCount(0);
  } finally {
    mailbox.close();
  }
});
