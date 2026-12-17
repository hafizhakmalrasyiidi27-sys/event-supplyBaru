
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const dbPath = process.env.EVENT_SUPPLY_DB_PATH || fileURLToPath(
  new URL("./database/event_supply.db", import.meta.url)
);

mkdirSync(dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);

db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA busy_timeout = 5000;");

console.log("SQLite database connected successfully.");

export default db;
