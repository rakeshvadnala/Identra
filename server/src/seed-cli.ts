// npm run db:seed: replaces all data with the sample data set.
import { loadConfig } from "./config.js";
import { createDb } from "./db.js";
import { seed } from "./seed.js";

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
try {
  console.log("Loaded sample data:", await seed(db));
} finally {
  await db.$disconnect();
}
