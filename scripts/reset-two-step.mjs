// Turns two-step sign-in off for a platform administrator who lost the phone and the recovery codes.
// Run on the server itself: ADMIN_EMAIL=... node scripts/reset-two-step.mjs
import mysql from "mysql2/promise";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
if (!email) {
  console.error("Set ADMIN_EMAIL.");
  process.exit(1);
}
const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [result] = await connection.execute(
    "UPDATE users SET twoStepEnabledAt = NULL, tokenVersion = tokenVersion + 1 WHERE email = ? AND role = 'super_admin' AND twoStepEnabledAt IS NOT NULL",
    [email]
  );
  console.log(
    result.affectedRows
      ? "Two-step sign-in is off for this account. Turn it on again after signing in."
      : "No platform administrator with this email has two-step sign-in on."
  );
} finally {
  await connection.end();
}
