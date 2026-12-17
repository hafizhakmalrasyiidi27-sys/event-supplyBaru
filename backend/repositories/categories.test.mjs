import test from "node:test";
import assert from "node:assert/strict";
import { createCategoriesRepository } from "./categories.mjs";
import { JENIS_DB, tambahKategori } from "./katalog-fixture.mjs";

test("factory menolak argumen yang bukan database", () => {
  assert.throws(() => createCategoriesRepository(null), TypeError);
  assert.throws(() => createCategoriesRepository({}), TypeError);
});

for (const [label, buat] of JENIS_DB) {
  test(`${label}: tanpa kategori mengembalikan array kosong`, async (t) => {
    const db = await buat(t);
    assert.deepEqual(createCategoriesRepository(db).listPublic(), []);
  });

  test(`${label}: bentuk baris sesuai kontrak dan berupa objek biasa`, async (t) => {
    const db = await buat(t);
    const id = tambahKategori(db, "Konsumsi", "Makanan");
    tambahKategori(db, "Dekorasi", null);
    const baris = createCategoriesRepository(db).listPublic();

    assert.deepEqual(baris[1], { id, name: "Konsumsi", description: "Makanan" });
    assert.equal(baris[0].description, null);
    for (const b of baris) {
      assert.equal(Object.getPrototypeOf(b), Object.prototype);
      assert.deepEqual(Object.keys(b), ["id", "name", "description"]);
      assert.ok(Number.isSafeInteger(b.id));
    }
  });

  test(`${label}: urut nama tanpa membedakan huruf besar/kecil, lalu ID, termasuk kategori kosong`, async (t) => {
    const db = await buat(t);
    const b2 = tambahKategori(db, "banana");
    const a1 = tambahKategori(db, "Apple");
    const a2 = tambahKategori(db, "apple"); // sama dengan "Apple" bila NOCASE, jadi urut ID
    const c = tambahKategori(db, "Cherry");
    const hasil = createCategoriesRepository(db).listPublic();
    assert.deepEqual(hasil.map((k) => k.id), [a1, a2, b2, c]);
  });

  test(`${label}: tidak mengubah data dan tidak membuka transaksi`, async (t) => {
    const db = await buat(t);
    tambahKategori(db, "A");
    const repo = createCategoriesRepository(db);
    repo.listPublic();
    assert.equal(db.isTransaction, false);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM categories").get().n, 1);
  });
}
