import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createTransactionRunner } from "./transaction.mjs";

function buatDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE catatan (id INTEGER PRIMARY KEY, isi TEXT NOT NULL)");
  return db;
}

function jumlah(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM catatan").get().n;
}

test("berhasil: data tersimpan dan nilai callback dikembalikan", () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);

  const hasil = jalankan(() => {
    db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("satu");
    return 42;
  });

  assert.equal(hasil, 42);
  assert.equal(jumlah(db), 1);
  db.close();
});

test("callback dijalankan tepat satu kali", () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);
  let panggilan = 0;

  jalankan(() => {
    panggilan += 1;
  });

  assert.equal(panggilan, 1);
  db.close();
});

test("error di callback: rollback dan error asli dilempar", () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);

  assert.throws(
    () =>
      jalankan(() => {
        db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("akan dibatalkan");
        throw new Error("gagal sengaja");
      }),
    /gagal sengaja/
  );

  assert.equal(jumlah(db), 0);
  db.close();
});

test("pelanggaran constraint di tengah transaksi membatalkan semuanya", () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);
  const insert = db.prepare("INSERT INTO catatan (isi) VALUES (?)");

  assert.throws(
    () =>
      jalankan(() => {
        insert.run("baris pertama");
        insert.run(null);
      }),
    /NOT NULL/
  );

  assert.equal(jumlah(db), 0);
  db.close();
});

test("async function ditolak sebelum callback dijalankan", async () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);
  let dijalankan = false;

  assert.throws(
    () =>
      jalankan(async () => {
        dijalankan = true;
        await null;
        db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("tidak boleh");
      }),
    /synchronous/
  );

  // Beri kesempatan pada kelanjutan async (kalau ada) untuk berjalan.
  await new Promise((selesai) => setImmediate(selesai));

  assert.equal(dijalankan, false);
  assert.equal(jumlah(db), 0);
  assert.equal(db.isTransaction, false);

  jalankan(() => {
    db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("masih bisa");
  });
  assert.equal(jumlah(db), 1);
  db.close();
});

test("callback biasa yang mengembalikan Promise ditolak dan di-rollback", async () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);

  assert.throws(
    () =>
      jalankan(() => {
        db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("di dalam transaksi");
        return Promise.resolve("tertunda");
      }),
    /synchronous/
  );

  assert.equal(jumlah(db), 0);
  assert.equal(db.isTransaction, false);
  db.close();
});

test("thenable ditolak dan rejection-nya tidak menjadi unhandled", async () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);
  let ditolak = false;
  const thenable = {
    then(_ok, tolak) {
      ditolak = true;
      tolak(new Error("ditolak thenable"));
    },
  };

  assert.throws(() => jalankan(() => thenable), /synchronous/);
  await new Promise((selesai) => setImmediate(selesai));

  assert.equal(ditolak, true);
  assert.equal(db.isTransaction, false);
  db.close();
});

test("kelanjutan async dari callback biasa tidak merusak runner berikutnya", async () => {
  // Pemeriksaan hanya melihat nilai kembalian. Pekerjaan yang tertunda tetap
  // berjalan di luar transaksi, jadi pemakai dilarang membuat callback seperti
  // ini. Tes ini hanya memastikan runner tetap sehat sesudahnya.
  const db = buatDb();
  const jalankan = createTransactionRunner(db);

  assert.throws(
    () => jalankan(() => Promise.resolve().then(() => "tertunda")),
    /synchronous/
  );
  await new Promise((selesai) => setImmediate(selesai));

  jalankan(() => {
    db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("pulih");
  });
  assert.equal(jumlah(db), 1);
  db.close();
});

test("COMMIT gagal: rollback, error asli dilempar, dan runner pulih", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE induk (id INTEGER PRIMARY KEY);
    CREATE TABLE anak (
      id INTEGER PRIMARY KEY,
      induk_id INTEGER NOT NULL REFERENCES induk (id) DEFERRABLE INITIALLY DEFERRED
    );
  `);
  const jalankan = createTransactionRunner(db);
  let callbackSelesai = false;

  assert.throws(
    () =>
      jalankan(() => {
        // Foreign key ditunda, jadi INSERT ini sukses dan baru gagal saat COMMIT.
        db.prepare("INSERT INTO anak (induk_id) VALUES (?)").run(99);
        callbackSelesai = true;
      }),
    /FOREIGN KEY/
  );

  assert.equal(callbackSelesai, true);
  assert.equal(db.isTransaction, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM anak").get().n, 0);

  jalankan(() => {
    db.prepare("INSERT INTO induk (id) VALUES (1)").run();
    db.prepare("INSERT INTO anak (induk_id) VALUES (1)").run();
  });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM anak").get().n, 1);
  assert.equal(db.isTransaction, false);
  db.close();
});

test("transaksi bersarang ditolak dan semuanya di-rollback", () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);

  assert.throws(
    () =>
      jalankan(() => {
        db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("luar");
        jalankan(() => {});
      }),
    /bersarang/
  );

  assert.equal(jumlah(db), 0);
  db.close();
});

test("callback bukan fungsi ditolak tanpa meninggalkan transaksi terbuka", () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);

  assert.throws(() => jalankan("bukan fungsi"), TypeError);

  jalankan(() => {
    db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("masih bisa");
  });
  assert.equal(jumlah(db), 1);
  db.close();
});

test("setelah kegagalan, transaksi berikutnya tetap bisa berjalan", () => {
  const db = buatDb();
  const jalankan = createTransactionRunner(db);

  assert.throws(() => jalankan(() => { throw new Error("gagal"); }));

  jalankan(() => {
    db.prepare("INSERT INTO catatan (isi) VALUES (?)").run("pulih");
  });
  assert.equal(jumlah(db), 1);
  db.close();
});

test("BEGIN IMMEDIATE: penulis lain tidak bisa masuk saat transaksi aktif", () => {
  const folder = mkdtempSync(join(tmpdir(), "es-tx-"));
  const berkas = join(folder, "uji.db");
  const dbA = new DatabaseSync(berkas);
  const dbB = new DatabaseSync(berkas);

  try {
    dbA.exec("CREATE TABLE catatan (id INTEGER PRIMARY KEY, isi TEXT NOT NULL)");
    dbA.exec("PRAGMA busy_timeout = 0");
    dbB.exec("PRAGMA busy_timeout = 0");
    const jalankanA = createTransactionRunner(dbA);
    const jalankanB = createTransactionRunner(dbB);

    jalankanA(() => {
      dbA.prepare("INSERT INTO catatan (isi) VALUES (?)").run("A");
      assert.throws(() => jalankanB(() => {}), /locked|busy/i);
    });

    const n = dbA.prepare("SELECT COUNT(*) AS n FROM catatan").get().n;
    assert.equal(n, 1);
  } finally {
    dbA.close();
    dbB.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
