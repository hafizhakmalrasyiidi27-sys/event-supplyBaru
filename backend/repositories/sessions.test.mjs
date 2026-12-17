import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createUsersRepository } from "./users.mjs";
import { createSessionsRepository } from "./sessions.mjs";
import { createTransactionRunner } from "../database/transaction.mjs";

const schemaSql = readFileSync(
  fileURLToPath(new URL("../database/schema.sql", import.meta.url)),
  "utf8"
);

// Token asli dibuat Arqam; yang disimpan dan dicari adalah SHA-256 heksadesimal.
const h = (teks) => createHash("sha256").update(teks).digest("hex");

const KEDALUWARSA = "2026-12-20T00:00:00.000Z";
const WAKTU_CABUT = "2026-12-15T07:00:00.000Z";
const WAKTU_CABUT_LAGI = "2026-12-15T09:00:00.000Z";

function siapkan(t) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(schemaSql);
  t.after(() => db.close());
  return {
    db,
    users: createUsersRepository(db),
    sessions: createSessionsRepository(db),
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

const TOKEN_HASH_SALAH = [
  h("x").toUpperCase(), // huruf besar
  h("x").slice(0, 63), // terlalu pendek
  h("x") + "0", // terlalu panjang
  "g" + h("x").slice(1), // bukan heksadesimal
  " " + h("x").slice(1), // spasi
  h("x") + "\n", // baris baru di akhir
  "0x" + h("x").slice(2), // awalan 0x
  "hash-token-1", // bentuk lama pada fixture
  "a".repeat(128), // SHA-512 bukan SHA-256
];

function sesiBaru(userId, tokenHash, purpose = "LOGIN") {
  return { userId, tokenHash, purpose, expiresAt: KEDALUWARSA };
}

function jumlahSesi(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n;
}

test("createSession mengembalikan ID positif dan menyimpan hash token", (t) => {
  const { db, users, sessions } = siapkan(t);
  const user = buatUser(users, "a@example.com");
  const id = sessions.createSession(sesiBaru(user.id, h("hash-token-1"), "RESET"));

  assert.ok(Number.isSafeInteger(id) && id > 0);
  const baris = db.prepare("SELECT * FROM sessions WHERE session_id = ?").get(id);
  assert.equal(baris.token_hash, h("hash-token-1"));
  assert.equal(baris.purpose, "RESET");
  assert.equal(baris.expires_at, KEDALUWARSA);
  assert.equal(baris.revoked_at, null);
});

test("findSessionByTokenHash mengembalikan sesi dan user tanpa passwordHash", (t) => {
  const { users, sessions } = siapkan(t);
  const user = buatUser(users, "b@example.com");
  const id = sessions.createSession(sesiBaru(user.id, h("hash-token-2")));

  const hasil = sessions.findSessionByTokenHash(h("hash-token-2"));
  assert.deepEqual(hasil, {
    sessionId: id,
    userId: user.id,
    purpose: "LOGIN",
    expiresAt: KEDALUWARSA,
    revokedAt: null,
    user: {
      id: user.id,
      name: "Akun Uji",
      email: "b@example.com",
      role: "STUDENT",
      statusAkun: "ACTIVE",
    },
  });
  assert.ok(!JSON.stringify(hasil).includes("hash-uji-bukan-asli"));
});

test("findSessionByTokenHash mengembalikan null untuk hash tidak dikenal atau input salah", (t) => {
  const { sessions } = siapkan(t);
  assert.equal(sessions.findSessionByTokenHash(h("tidak-ada")), null);
  assert.equal(sessions.findSessionByTokenHash("tidak-ada"), null);
  assert.equal(sessions.findSessionByTokenHash(""), null);
  assert.equal(sessions.findSessionByTokenHash(undefined), null);
  assert.equal(sessions.findSessionByTokenHash(123), null);
});

test("sesi yang sudah dicabut atau kedaluwarsa tetap dikembalikan apa adanya", (t) => {
  const { users, sessions } = siapkan(t);
  const user = buatUser(users, "c@example.com");
  const id = sessions.createSession({
    ...sesiBaru(user.id, h("hash-token-3")),
    expiresAt: "2020-01-01T00:00:00.000Z",
  });
  sessions.revokeSession(id, WAKTU_CABUT);

  const hasil = sessions.findSessionByTokenHash(h("hash-token-3"));
  assert.equal(hasil.expiresAt, "2020-01-01T00:00:00.000Z");
  assert.equal(hasil.revokedAt, WAKTU_CABUT);
});

test("createSession menolak user yang tidak ada (foreign key)", (t) => {
  const { db, sessions } = siapkan(t);
  assert.throws(
    () => sessions.createSession(sesiBaru(999, h("hash-token-4"))),
    /FOREIGN KEY/
  );
  assert.equal(jumlahSesi(db), 0);
});

test("createSession menolak hash token yang kembar", (t) => {
  const { db, users, sessions } = siapkan(t);
  const user = buatUser(users, "d@example.com");
  sessions.createSession(sesiBaru(user.id, h("hash-kembar")));

  assert.throws(
    () => sessions.createSession(sesiBaru(user.id, h("hash-kembar"))),
    /UNIQUE/
  );
  assert.equal(jumlahSesi(db), 1);
});

test("createSession menolak input yang tidak valid", (t) => {
  const { db, users, sessions } = siapkan(t);
  const user = buatUser(users, "e@example.com");
  const dasar = sesiBaru(user.id, h("hash-token-5"));

  const salah = [
    null,
    "teks",
    { ...dasar, userId: 0 },
    { ...dasar, userId: "1" },
    { ...dasar, tokenHash: "" },
    { ...dasar, tokenHash: 123 },
    { ...dasar, tokenHash: null },
    { ...dasar, tokenHash: undefined },
    ...TOKEN_HASH_SALAH.map((tokenHash) => ({ ...dasar, tokenHash })),
    { ...dasar, purpose: "ADMIN" },
    { ...dasar, expiresAt: "besok" },
    { ...dasar, expiresAt: "2026-12-20 00:00:00" },
    { ...dasar, expiresAt: "2026-02-30T00:00:00Z" },
    { ...dasar, expiresAt: "2025-02-29T00:00:00Z" },
    { ...dasar, expiresAt: "2026-12-20T24:00:00Z" },
    { ...dasar, expiresAt: "2026-12-20T00:60:00Z" },
    { ...dasar, expiresAt: "2026-12-20T00:00:60Z" },
    { ...dasar, expiresAt: "2026-12-20T00:00:00.1Z" },
  ];
  for (const data of salah) {
    assert.throws(() => sessions.createSession(data), TypeError);
  }
  assert.equal(jumlahSesi(db), 0);
});

test("findSessionByTokenHash menolak hash yang bukan SHA-256 huruf kecil", (t) => {
  const { users, sessions } = siapkan(t);
  const user = buatUser(users, "j@example.com");
  sessions.createSession(sesiBaru(user.id, h("hash-token-7")));

  for (const salah of TOKEN_HASH_SALAH) {
    assert.equal(sessions.findSessionByTokenHash(salah), null);
  }
  // Huruf besar dari hash yang tersimpan tidak boleh ikut cocok.
  assert.equal(sessions.findSessionByTokenHash(h("hash-token-7").toUpperCase()), null);
  assert.notEqual(sessions.findSessionByTokenHash(h("hash-token-7")), null);
});

test("findSessionByTokenHash tidak mencari hash di luar format meski ada barisnya", (t) => {
  const { db, users, sessions } = siapkan(t);
  const user = buatUser(users, "k@example.com");
  db.prepare(
    "INSERT INTO sessions (user_id, token_hash, purpose, expires_at) VALUES (?, ?, 'LOGIN', ?)"
  ).run(user.id, "token-bentuk-lama", KEDALUWARSA);

  assert.equal(sessions.findSessionByTokenHash("token-bentuk-lama"), null);
});

test("revokeSession idempoten dan tidak menimpa waktu pencabutan pertama", (t) => {
  const { users, sessions } = siapkan(t);
  const user = buatUser(users, "f@example.com");
  const id = sessions.createSession(sesiBaru(user.id, h("hash-token-6")));

  assert.equal(sessions.revokeSession(id, WAKTU_CABUT), 1);
  assert.equal(sessions.revokeSession(id, WAKTU_CABUT_LAGI), 0);
  assert.equal(
    sessions.findSessionByTokenHash(h("hash-token-6")).revokedAt,
    WAKTU_CABUT
  );
});

test("revokeSession mengembalikan 0 untuk ID tidak ada dan menolak input salah", (t) => {
  const { sessions } = siapkan(t);
  assert.equal(sessions.revokeSession(999, WAKTU_CABUT), 0);
  assert.throws(() => sessions.revokeSession(0, WAKTU_CABUT), TypeError);
  assert.throws(() => sessions.revokeSession("1", WAKTU_CABUT), TypeError);
  assert.throws(() => sessions.revokeSession(1, "2026-12-15"), TypeError);
  assert.throws(() => sessions.revokeSession(1, "2026-02-30T00:00:00Z"), TypeError);
  assert.throws(() => sessions.revokeSession(1, "2026-12-15T24:00:00Z"), TypeError);
});

test("revokeAllUserSessions hanya mencabut sesi aktif milik user tersebut", (t) => {
  const { users, sessions } = siapkan(t);
  const a = buatUser(users, "g@example.com");
  const b = buatUser(users, "h@example.com");
  const sudahDicabut = sessions.createSession(sesiBaru(a.id, h("a-lama")));
  sessions.createSession(sesiBaru(a.id, h("a-login")));
  sessions.createSession(sesiBaru(a.id, h("a-reset"), "RESET"));
  sessions.createSession(sesiBaru(b.id, h("b-login")));
  sessions.revokeSession(sudahDicabut, WAKTU_CABUT);

  assert.equal(sessions.revokeAllUserSessions(a.id, WAKTU_CABUT_LAGI), 2);
  assert.equal(sessions.revokeAllUserSessions(a.id, WAKTU_CABUT_LAGI), 0);

  assert.equal(sessions.findSessionByTokenHash(h("a-lama")).revokedAt, WAKTU_CABUT);
  assert.equal(sessions.findSessionByTokenHash(h("a-login")).revokedAt, WAKTU_CABUT_LAGI);
  assert.equal(sessions.findSessionByTokenHash(h("a-reset")).revokedAt, WAKTU_CABUT_LAGI);
  assert.equal(sessions.findSessionByTokenHash(h("b-login")).revokedAt, null);
});

test("revokeAllUserSessions menolak input yang tidak valid", (t) => {
  const { sessions } = siapkan(t);
  assert.throws(() => sessions.revokeAllUserSessions(0, WAKTU_CABUT), TypeError);
  assert.throws(() => sessions.revokeAllUserSessions(1, "kemarin"), TypeError);
  assert.throws(() => sessions.revokeAllUserSessions(1, "2025-02-29T00:00:00Z"), TypeError);
  assert.throws(() => sessions.revokeAllUserSessions(1, "2026-12-15T23:60:00Z"), TypeError);
});

test("createSession di dalam transaksi yang gagal ikut dibatalkan", (t) => {
  const { db, users, sessions } = siapkan(t);
  const jalankan = createTransactionRunner(db);
  const user = buatUser(users, "i@example.com");

  assert.throws(
    () =>
      jalankan(() => {
        sessions.createSession(sesiBaru(user.id, h("hash-batal")));
        throw new Error("gagal sengaja");
      }),
    /gagal sengaja/
  );
  assert.equal(jumlahSesi(db), 0);
  assert.equal(sessions.findSessionByTokenHash(h("hash-batal")), null);
});
