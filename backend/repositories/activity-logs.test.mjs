import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createUsersRepository } from "./users.mjs";
import { createActivityLogsRepository } from "./activity-logs.mjs";
import { createTransactionRunner } from "../database/transaction.mjs";

const schemaSql = readFileSync(
  fileURLToPath(new URL("../database/schema.sql", import.meta.url)),
  "utf8"
);

function siapkan(t) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(schemaSql);
  t.after(() => db.close());
  return {
    db,
    users: createUsersRepository(db),
    logs: createActivityLogsRepository(db),
  };
}

function buatUser(users, email) {
  return users.createUser({
    name: "Akun Uji",
    email,
    passwordHash: "hash-uji-bukan-asli",
    phone: null,
    role: "STUDENT",
  });
}

function jumlahLog(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM activity_logs").get().n;
}

test("createActivityLog mengembalikan ID positif dan menyimpan semua field", (t) => {
  const { db, users, logs } = siapkan(t);
  const user = buatUser(users, "a@example.com");
  const id = logs.createActivityLog({
    actorId: user.id,
    targetUserId: user.id,
    action: "LOGIN",
    result: "SUCCESS",
  });

  assert.ok(Number.isSafeInteger(id) && id > 0);
  const baris = db.prepare("SELECT * FROM activity_logs WHERE log_id = ?").get(id);
  assert.equal(baris.actor_id, user.id);
  assert.equal(baris.target_user_id, user.id);
  assert.equal(baris.action, "LOGIN");
  assert.equal(baris.result, "SUCCESS");
  assert.match(baris.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test("actorId dan targetUserId boleh kosong (login gagal tanpa akun)", (t) => {
  const { db, logs } = siapkan(t);
  const id1 = logs.createActivityLog({ action: "LOGIN", result: "FAILED" });
  const id2 = logs.createActivityLog({
    actorId: null,
    targetUserId: null,
    action: "REGISTER",
    result: "FAILED",
  });

  assert.ok(id2 > id1);
  const baris = db.prepare("SELECT * FROM activity_logs WHERE log_id = ?").get(id1);
  assert.equal(baris.actor_id, null);
  assert.equal(baris.target_user_id, null);
});

test("menerima semua kombinasi action dan result yang diizinkan", (t) => {
  const { db, logs } = siapkan(t);
  for (const action of ["REGISTER", "LOGIN", "LOGOUT"]) {
    for (const result of ["SUCCESS", "FAILED"]) {
      logs.createActivityLog({ action, result });
    }
  }
  assert.equal(jumlahLog(db), 6);
});

test("menolak input yang tidak valid dan tidak menulis apa pun", (t) => {
  const { db, logs } = siapkan(t);
  const dasar = { action: "LOGIN", result: "SUCCESS" };

  const salah = [
    null,
    "teks",
    { ...dasar, action: "SUSPEND_USER" },
    { ...dasar, action: "login" },
    { ...dasar, action: undefined },
    { ...dasar, result: "OK" },
    { ...dasar, result: undefined },
    { ...dasar, actorId: 0 },
    { ...dasar, actorId: "1" },
    { ...dasar, targetUserId: -1 },
    { ...dasar, targetUserId: 1.5 },
  ];
  for (const data of salah) {
    assert.throws(() => logs.createActivityLog(data), TypeError);
  }
  assert.equal(jumlahLog(db), 0);
});

test("menolak actor atau target yang tidak ada (foreign key)", (t) => {
  const { db, logs } = siapkan(t);
  assert.throws(
    () => logs.createActivityLog({ actorId: 999, action: "LOGIN", result: "SUCCESS" }),
    /FOREIGN KEY/
  );
  assert.throws(
    () => logs.createActivityLog({ targetUserId: 999, action: "LOGIN", result: "SUCCESS" }),
    /FOREIGN KEY/
  );
  assert.equal(jumlahLog(db), 0);
});

test("createActivityLog di dalam transaksi yang gagal ikut dibatalkan", (t) => {
  const { db, users, logs } = siapkan(t);
  const jalankan = createTransactionRunner(db);
  const user = buatUser(users, "b@example.com");

  assert.throws(
    () =>
      jalankan(() => {
        logs.createActivityLog({
          actorId: user.id,
          action: "REGISTER",
          result: "SUCCESS",
        });
        throw new Error("gagal sengaja");
      }),
    /gagal sengaja/
  );
  assert.equal(jumlahLog(db), 0);
});
