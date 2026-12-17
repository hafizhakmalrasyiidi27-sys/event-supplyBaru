import db from "../database.mjs";

const rows = db
  .prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  )
  .all();

console.log("Tabel yang ada:", rows.map((r) => r.name));
