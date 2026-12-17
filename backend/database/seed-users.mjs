import db from "../database.mjs";
import { hashPassword } from "./password.mjs";

try {
  process.loadEnvFile();
} catch {
  // .env tidak ditemukan, dicek di bawah
}

const password = process.env.DEMO_PASSWORD;
if (!password) {
  console.log("DEMO_PASSWORD belum diisi di backend/.env");
  process.exit(1);
}

const insert = db.prepare(
  "INSERT OR IGNORE INTO users (nama, email, password_hash, role) VALUES (?, ?, ?, ?)"
);

const akun = [
  ["Admin Event Supply", "admin@example.com", "ADMIN"],
  ["Vendor Terverifikasi", "vendor.verified@example.com", "VENDOR"],
  ["Vendor Menunggu", "vendor.pending@example.com", "VENDOR"],
  ["Mahasiswa Demo", "mahasiswa@example.com", "STUDENT"],
];

for (const [nama, email, role] of akun) {
  insert.run(nama, email, await hashPassword(password), role);
}

console.log("Seed akun berhasil dijalankan.");
