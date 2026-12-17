import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createUsersRepository } from "./users.mjs";
import { createTransactionRunner } from "../database/transaction.mjs";

const schemaSql = readFileSync(
  fileURLToPath(new URL("../database/schema.sql", import.meta.url)),
  "utf8"
);

function siapkan() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(schemaSql);
  return { db, repo: createUsersRepository(db) };
}

const DATA = {
  name: "Akun Uji",
  email: "Uji@Example.com",
  passwordHash: "hash-uji-bukan-asli",
  phone: null,
  role: "STUDENT",
};

function jumlahUser(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
}

test("createUser mengembalikan record tanpa passwordHash, status ACTIVE", () => {
  const { db, repo } = siapkan();
  const dibuat = repo.createUser(DATA);

  assert.ok(Number.isSafeInteger(dibuat.id) && dibuat.id > 0);
  assert.deepEqual(dibuat, {
    id: dibuat.id,
    name: "Akun Uji",
    email: "uji@example.com",
    role: "STUDENT",
    statusAkun: "ACTIVE",
  });
  assert.equal("passwordHash" in dibuat, false);
  db.close();
});

test("email disimpan huruf kecil dan phone opsional", () => {
  const { db, repo } = siapkan();
  repo.createUser({ ...DATA, phone: "081200000000" });

  const baris = db.prepare("SELECT email, no_hp FROM users").get();
  assert.equal(baris.email, "uji@example.com");
  assert.equal(baris.no_hp, "081200000000");
  db.close();
});

test("email kembar (beda huruf) menghasilkan DUPLICATE_EMAIL", () => {
  const { db, repo } = siapkan();
  repo.createUser(DATA);

  assert.throws(
    () => repo.createUser({ ...DATA, email: "UJI@EXAMPLE.COM" }),
    (error) =>
      error.code === "DUPLICATE_EMAIL" && !error.message.includes("example")
  );
  assert.equal(jumlahUser(db), 1);
  db.close();
});

function galatSqlite(pesan, errcode, code = "ERR_SQLITE_ERROR") {
  return Object.assign(new Error(pesan), { code, errcode });
}

function repoDenganGalat(galat) {
  return createUsersRepository({
    prepare: () => ({
      run() {
        throw galat;
      },
      get() {
        return undefined;
      },
    }),
  });
}

test("error SQLite asli untuk email kembar membawa metadata terstruktur", () => {
  // Menjaga asumsi kode: kalau versi Node mengubah bentuk error, tes ini gagal.
  const { db, repo } = siapkan();
  repo.createUser(DATA);

  let galat;
  try {
    db.prepare(
      "INSERT INTO users (nama, email, password_hash, role) VALUES (?, ?, ?, ?)"
    ).run("Lain", "UJI@example.com", "hash-uji-bukan-asli", "STUDENT");
  } catch (error) {
    galat = error;
  }

  assert.ok(galat, "INSERT kembar seharusnya gagal");
  assert.equal(galat.code, "ERR_SQLITE_ERROR");
  assert.equal(galat.errcode, 2067);
  assert.equal(galat.message, "UNIQUE constraint failed: users.email");
  db.close();
});

test("hanya UNIQUE pada users.email yang menjadi DUPLICATE_EMAIL", () => {
  const bukanDuplikat = [
    // Hanya pesan yang cocok, tanpa metadata SQLite: tidak boleh dipetakan.
    new Error("UNIQUE constraint failed: users.email"),
    galatSqlite("UNIQUE constraint failed: users.email", undefined, "LAIN"),
    // Kode benar, tetapi errcode hilang atau bukan UNIQUE biasa.
    galatSqlite("UNIQUE constraint failed: users.email", undefined),
    galatSqlite("UNIQUE constraint failed: users.email", 1555),
    // Metadata UNIQUE benar, tetapi constraint lain.
    galatSqlite("UNIQUE constraint failed: sessions.token_hash", 2067),
    galatSqlite("UNIQUE constraint failed: users.email, users.nama", 2067),
    galatSqlite("UNIQUE constraint failed: users.email_cadangan", 2067),
    // Kode lain (PRIMARY KEY, NOT NULL, CHECK, FOREIGN KEY).
    galatSqlite("UNIQUE constraint failed: users.user_id", 1555),
    galatSqlite("NOT NULL constraint failed: users.email", 1299),
    galatSqlite("CHECK constraint failed: role IN ('ADMIN')", 275),
    galatSqlite("FOREIGN KEY constraint failed", 787),
    // Pesan ada di tengah teks lain.
    galatSqlite("gagal: UNIQUE constraint failed: users.email", 2067),
  ];

  for (const galat of bukanDuplikat) {
    assert.throws(
      () => repoDenganGalat(galat).createUser(DATA),
      (error) => error === galat && error.code !== "DUPLICATE_EMAIL",
      galat.message
    );
  }

  assert.throws(
    () =>
      repoDenganGalat(
        galatSqlite("UNIQUE constraint failed: users.email", 2067)
      ).createUser(DATA),
    (error) =>
      error.code === "DUPLICATE_EMAIL" && !error.message.includes("example")
  );
});

test("createUser menolak data tidak valid tanpa menulis apa pun", () => {
  const { db, repo } = siapkan();
  const salah = [
    null,
    "bukan objek",
    { ...DATA, name: "" },
    { ...DATA, email: 123 },
    { ...DATA, passwordHash: undefined },
    { ...DATA, phone: 123 },
    { ...DATA, role: "SUPERADMIN" },
  ];

  for (const data of salah) {
    assert.throws(() => repo.createUser(data), TypeError);
  }
  assert.equal(jumlahUser(db), 0);
  db.close();
});

test("findUserByEmail mengembalikan passwordHash, tanpa membedakan huruf", () => {
  const { db, repo } = siapkan();
  const dibuat = repo.createUser(DATA);

  assert.deepEqual(repo.findUserByEmail("UJI@example.COM"), {
    id: dibuat.id,
    name: "Akun Uji",
    email: "uji@example.com",
    role: "STUDENT",
    statusAkun: "ACTIVE",
    passwordHash: "hash-uji-bukan-asli",
  });
  assert.equal(repo.findUserByEmail("tidak@ada.com"), null);
  db.close();
});

test("findUserByEmail memperlakukan input aneh sebagai data", () => {
  const { db, repo } = siapkan();
  repo.createUser(DATA);

  for (const email of [null, undefined, 123, "", "' OR 1=1 --"]) {
    assert.equal(repo.findUserByEmail(email), null);
  }
  db.close();
});

test("findUserById tanpa passwordHash dan null bila tidak valid", () => {
  const { db, repo } = siapkan();
  const dibuat = repo.createUser(DATA);

  const ditemukan = repo.findUserById(dibuat.id);
  assert.deepEqual(ditemukan, dibuat);
  assert.equal("passwordHash" in ditemukan, false);

  for (const id of [999, 0, -1, 1.5, "1", null, undefined]) {
    assert.equal(repo.findUserById(id), null);
  }
  db.close();
});

test("statusAkun SUSPENDED terbaca dari data terkini", () => {
  const { db, repo } = siapkan();
  const dibuat = repo.createUser(DATA);
  db.prepare("UPDATE users SET status_akun = 'SUSPENDED' WHERE user_id = ?").run(
    dibuat.id
  );

  assert.equal(repo.findUserById(dibuat.id).statusAkun, "SUSPENDED");
  assert.equal(repo.findUserByEmail(DATA.email).statusAkun, "SUSPENDED");
  db.close();
});

test("updateLastLogin mengembalikan jumlah baris terdampak", () => {
  const { db, repo } = siapkan();
  const dibuat = repo.createUser(DATA);
  const baca = () =>
    db.prepare("SELECT last_login_at FROM users WHERE user_id = ?").get(dibuat.id)
      .last_login_at;

  assert.equal(baca(), null);
  assert.equal(repo.updateLastLogin(dibuat.id, "2026-12-14T12:00:00Z"), 1);
  assert.equal(baca(), "2026-12-14T12:00:00Z");
  assert.equal(repo.updateLastLogin(dibuat.id, "2026-12-14T12:00:00.123Z"), 1);
  assert.equal(repo.updateLastLogin(dibuat.id, "2024-02-29T23:59:59Z"), 1);
  assert.equal(repo.updateLastLogin(999, "2026-12-14T12:00:00Z"), 0);
  db.close();
});

test("updateLastLogin menolak id dan timestamp tidak valid", () => {
  const { db, repo } = siapkan();
  const dibuat = repo.createUser(DATA);

  for (const timestamp of [
    "2026-12-14",
    "2026-12-14T12:00:00+07:00",
    "kemarin",
    123,
    null,
    // Pola benar tetapi bukan waktu yang valid menurut kalender.
    "2026-02-30T12:00:00Z",
    "2025-02-29T12:00:00Z",
    "2026-13-01T12:00:00Z",
    "2026-12-14T24:00:00Z",
    "2026-12-14T12:60:00Z",
    "2026-12-14T12:00:60Z",
  ]) {
    assert.throws(() => repo.updateLastLogin(dibuat.id, timestamp), TypeError);
  }
  for (const id of [0, -1, 1.5, "1", null]) {
    assert.throws(() => repo.updateLastLogin(id, "2026-12-14T12:00:00Z"), TypeError);
  }
  db.close();
});

test("createUser di dalam runInTransaction ikut di-rollback", () => {
  const { db, repo } = siapkan();
  const jalankan = createTransactionRunner(db);

  assert.throws(
    () =>
      jalankan(() => {
        repo.createUser(DATA);
        throw new Error("gagal sengaja");
      }),
    /gagal sengaja/
  );
  assert.equal(repo.findUserByEmail(DATA.email), null);

  const dibuat = jalankan(() => repo.createUser(DATA));
  assert.equal(repo.findUserByEmail(DATA.email).id, dibuat.id);
  db.close();
});
