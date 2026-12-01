import "dotenv/config";
import pg from "pg";

const { Pool } = pg;

// Use the hosted database when DATABASE_URL is provided.
// Otherwise, connect to the local PostgreSQL database.
const config = process.env.DATABASE_URL
  ? {
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 10000,
    }
  : {
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT || 5432),
      database: process.env.PGDATABASE,
      user: process.env.PGUSER,
      password: process.env.PGPASSWORD || undefined,
      connectionTimeoutMillis: 5000,
    };

export const pool = new Pool(config);

pool.on("error", (error) => {
  console.error("Database connection error:", error);
});
