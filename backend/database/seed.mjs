import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import db from "../database.mjs";
import { createTransactionRunner } from "./transaction.mjs";

const seedPath = fileURLToPath(new URL("./seed.sql", import.meta.url));
const seedSql = readFileSync(seedPath, "utf8");

createTransactionRunner(db)(() => db.exec(seedSql));
console.log("Seed berhasil dijalankan.");
