import test from "node:test";
import assert from "node:assert/strict";
import { isValidUtcTimestamp } from "./utc-timestamp.mjs";

test("menerima UTC ISO 8601 dengan dan tanpa tiga digit milidetik", () => {
  for (const nilai of [
    "2026-12-15T07:00:00Z",
    "2026-12-15T07:00:00.000Z",
    "2026-12-15T23:59:59.999Z",
    "2026-01-01T00:00:00Z",
  ]) {
    assert.equal(isValidUtcTimestamp(nilai), true, nilai);
  }
});

test("menerima 29 Februari hanya pada tahun kabisat", () => {
  assert.equal(isValidUtcTimestamp("2024-02-29T00:00:00Z"), true);
  assert.equal(isValidUtcTimestamp("2000-02-29T00:00:00Z"), true);
  assert.equal(isValidUtcTimestamp("2025-02-29T00:00:00Z"), false);
  assert.equal(isValidUtcTimestamp("1900-02-29T00:00:00Z"), false);
});

test("menolak tanggal yang tidak ada di kalender", () => {
  for (const nilai of [
    "2026-02-30T00:00:00Z",
    "2026-04-31T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-00-10T00:00:00Z",
    "2026-12-00T00:00:00Z",
    "2026-12-32T00:00:00Z",
    "0000-01-01T00:00:00Z",
  ]) {
    assert.equal(isValidUtcTimestamp(nilai), false, nilai);
  }
});

test("menolak jam, menit, dan detik di luar rentang", () => {
  for (const nilai of [
    "2026-12-15T24:00:00Z",
    "2026-12-15T23:60:00Z",
    "2026-12-15T23:59:60Z",
    "2026-12-15T99:99:99Z",
  ]) {
    assert.equal(isValidUtcTimestamp(nilai), false, nilai);
  }
});

test("menolak format yang bukan UTC ISO 8601 ketat", () => {
  for (const nilai of [
    "2026-12-15",
    "2026-12-15 07:00:00",
    "2026-12-15T07:00:00",
    "2026-12-15T07:00:00+07:00",
    "2026-12-15T07:00:00z",
    "2026-12-15T07:00:00.1Z",
    "2026-12-15T07:00:00.12Z",
    "2026-12-15T07:00:00.1234Z",
    " 2026-12-15T07:00:00Z",
    "2026-12-15T07:00:00Z\n",
    "kemarin",
    "",
  ]) {
    assert.equal(isValidUtcTimestamp(nilai), false, JSON.stringify(nilai));
  }
});

test("menolak nilai yang bukan string", () => {
  for (const nilai of [null, undefined, 123, new Date(), {}, [], true]) {
    assert.equal(isValidUtcTimestamp(nilai), false);
  }
});
