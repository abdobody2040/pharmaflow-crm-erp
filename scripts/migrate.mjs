// Applies the SQL files in drizzle/ that the database does not have yet.
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";

const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  await migrate(drizzle(connection), { migrationsFolder: "drizzle" });
  console.log("The database is up to date.");
} finally {
  await connection.end();
}
