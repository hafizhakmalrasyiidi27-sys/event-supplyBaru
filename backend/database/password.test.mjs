import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import {
  hashPassword,
  verifyPassword,
  createDummyPasswordHash,
} from "./password.mjs";

const PASSWORD = "password-uji-bukan-asli";
const POLA_V2 = /^scrypt\$v2\$N=131072,r=8,p=1\$[0-9a-f]{32}\$[0-9a-f]{128}$/;

// Hash format lama, dibuat persis seperti password.mjs versi sebelumnya.
function buatHashLama(plain) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(plain, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

const HASH_V2 = await hashPassword(PASSWORD);

test("hash baru berformat v2 dan bisa diverifikasi", async () => {
  assert.match(HASH_V2, POLA_V2);
  assert.equal(await verifyPassword(PASSWORD, HASH_V2), true);
});

test("password salah gagal", async () => {
  assert.equal(await verifyPassword("salah", HASH_V2), false);
});

test("password sama menghasilkan hash berbeda", async () => {
  const lain = await hashPassword(PASSWORD);
  assert.notEqual(lain, HASH_V2);
});

test("hash format lama tetap bisa diverifikasi", async () => {
  const lama = buatHashLama(PASSWORD);
  assert.equal(await verifyPassword(PASSWORD, lama), true);
  assert.equal(await verifyPassword("salah", lama), false);
});

test("profil scrypt yang tidak dikenal ditolak", async () => {
  const bagian = HASH_V2.split("$");
  const ubah = (indeks, nilai) => {
    const salinan = [...bagian];
    salinan[indeks] = nilai;
    return salinan.join("$");
  };

  assert.equal(await verifyPassword(PASSWORD, ubah(2, "N=1024,r=8,p=1")), false);
  assert.equal(await verifyPassword(PASSWORD, ubah(2, "N=1048576,r=8,p=1")), false);
  assert.equal(await verifyPassword(PASSWORD, ubah(2, "N=131072,r=8,p=2")), false);
  assert.equal(await verifyPassword(PASSWORD, ubah(1, "v3")), false);
});

test("hash rusak mengembalikan false, bukan error", async () => {
  const rusak = [
    "",
    "abc",
    "scrypt$zz$yy",
    "bcrypt$" + "a".repeat(32) + "$" + "b".repeat(128),
    "scrypt$" + "a".repeat(32) + "$" + "b".repeat(10),
    buatHashLama(PASSWORD) + "$tambahan",
    HASH_V2 + "$tambahan",
    HASH_V2.slice(0, -1),
    HASH_V2.toUpperCase(),
  ];
  for (const stored of rusak) {
    assert.equal(await verifyPassword(PASSWORD, stored), false);
  }
});

test("input bukan teks mengembalikan false", async () => {
  assert.equal(await verifyPassword(null, HASH_V2), false);
  assert.equal(await verifyPassword(PASSWORD, undefined), false);
  assert.equal(await verifyPassword(123, 456), false);
});

test("hashPassword menolak input bukan teks", async () => {
  await assert.rejects(() => hashPassword(null), TypeError);
});

test("kegagalan infrastruktur dilempar, bukan dianggap password salah", async () => {
  await assert.rejects(() => verifyPassword(PASSWORD, HASH_V2, { maxmem: 1024 }));
  await assert.rejects(() => hashPassword(PASSWORD, { maxmem: 1024 }));
});

test("hash dummy valid berformat v2 dan berbeda tiap pembuatan", async () => {
  const a = await createDummyPasswordHash();
  const b = await createDummyPasswordHash();
  assert.match(a, POLA_V2);
  assert.notEqual(a, b);
  assert.equal(await verifyPassword(PASSWORD, a), false);
});
