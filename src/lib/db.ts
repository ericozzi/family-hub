import { Pool } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var familyHubPool: Pool | undefined;
}

export const db =
  global.familyHubPool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10
  });

if (process.env.NODE_ENV !== "production") {
  global.familyHubPool = db;
}
