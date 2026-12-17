import db from "../database.mjs";
import { migrateDatabase } from "./migrate.mjs";

const hasil = await migrateDatabase(db);

if (hasil.dibuat) {
  console.log(`Database baru dibuat (versi ${hasil.ke}).`);
} else if (hasil.dari === hasil.ke) {
  console.log(`Database sudah versi ${hasil.ke}, tidak ada yang diubah.`);
} else {
  console.log(`Migrasi versi ${hasil.dari} ke ${hasil.ke} selesai.`);
  if (hasil.backupPath) console.log(`Cadangan sebelum migrasi: ${hasil.backupPath}`);
}
