import db from "../database.mjs";

const sql = process.argv[2];

if (!sql || !sql.trim().toLowerCase().startsWith("select")) {
  console.log('Cara pakai: node database/query.mjs "SELECT * FROM categories"');
  console.log("Hanya query SELECT (hanya membaca) yang diizinkan.");
  process.exit(1);
}

const rows = db.prepare(sql).all();
console.table(rows);
