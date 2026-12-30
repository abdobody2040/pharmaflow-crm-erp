/** Stops a production server from starting with settings that are missing or unsafe. */
export function assertProductionEnvironment(env = process.env) {
  if (env.NODE_ENV === "development") return;
  const problems = ["DATABASE_URL", "JWT_SECRET", "APP_URL"].filter(
    key => !env[key]?.trim()
  );
  if (env.APP_URL && !URL.canParse(env.APP_URL))
    problems.push("APP_URL (needs a full address such as https://example.com)");
  for (const key of [
    "JWT_SECRET",
    "JWT_SECRET_PREVIOUS",
    "WEBHOOK_SIGNING_KEY",
    "SECRETS_KEY",
  ]) {
    const value = env[key];
    if (value && (value.length < 32 || value.startsWith("replace_with")))
      problems.push(`${key} (needs 32 or more random characters)`);
  }
  if (env.SMTP_URL && !env.MAIL_FROM) problems.push("MAIL_FROM");
  if (problems.length)
    throw new Error(`Missing or unsafe settings: ${problems.join(", ")}`);
}
