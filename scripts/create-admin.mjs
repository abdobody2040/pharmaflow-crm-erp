// Creates the first platform administrator. Reads ADMIN_EMAIL and ADMIN_PASSWORD from the environment.
import { randomBytes, scryptSync } from "node:crypto";
import mysql from "mysql2/promise";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? "";
if (!email?.includes("@") || password.length < 14) {
  console.error(
    "Set ADMIN_EMAIL, and ADMIN_PASSWORD with at least 14 characters."
  );
  process.exit(1);
}

const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [existing] = await connection.execute(
    "SELECT id FROM users WHERE role = 'super_admin' LIMIT 1"
  );
  if (existing.length) {
    console.log(
      "A platform administrator already exists; nothing was changed."
    );
  } else {
    // Same format as hashPassword in server/security/localJwt.ts.
    const salt = randomBytes(16).toString("base64url");
    const hash = scryptSync(password, salt, 64).toString("base64url");
    await connection.execute(
      "INSERT INTO users (openId, tenantId, name, email, passwordHash, loginMethod, role, status) VALUES (?, NULL, 'Platform Operator', ?, ?, 'local_jwt', 'super_admin', 'active')",
      [`local:superadmin:${email}`, email, `scrypt$${salt}$${hash}`]
    );
    console.log(`Platform administrator created: ${email}`);
  }
} finally {
  await connection.end();
}
