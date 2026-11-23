// Drizzle Kit configuration.
// It tells Drizzle where our tables are described and which database to use.
// Run `npm run db:push` to create/update the tables in your database.
import { config } from "dotenv";

// Load our secrets from .env.local (the same file Next.js uses).
config({ path: ".env.local" });
config(); // also read a plain ".env" file if you have one
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});
