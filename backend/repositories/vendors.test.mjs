import test from "node:test";
import assert from "node:assert/strict";
import { createVendorsRepository } from "./vendors.mjs";
import { JENIS_DB, tambahUser, tambahVendor } from "./katalog-fixture.mjs";

test("factory menolak argumen yang bukan database", () => {
  assert.throws(() => createVendorsRepository(null), TypeError);
  assert.throws(() => createVendorsRepository({}), TypeError);
});

for (const [label, buat] of JENIS_DB) {
  test(`${label}: vendor VERIFIED milik akun ACTIVE VENDOR tampil, tanpa syarat produk aktif`, async (t) => {
    const db = await buat(t);
    const id = tambahVendor(db, { nama: "Toko Sehat", alamat: "Surabaya", deskripsi: "Perlengkapan" });
    const hasil = createVendorsRepository(db).findPublicById(id);

    assert.deepEqual(hasil, {
      id,
      name: "Toko Sehat",
      address: "Surabaya",
      description: "Perlengkapan",
      verificationStatus: "VERIFIED",
    });
    assert.equal(Object.getPrototypeOf(hasil), Object.prototype);
  });

  test(`${label}: kolom pribadi tidak pernah ikut`, async (t) => {
    const db = await buat(t);
    const id = tambahVendor(db, {});
    const kunci = Object.keys(createVendorsRepository(db).findPublicById(id));
    assert.deepEqual(kunci, ["id", "name", "address", "description", "verificationStatus"]);
  });

  test(`${label}: alamat dan deskripsi kosong dikembalikan sebagai null`, async (t) => {
    const db = await buat(t);
    const id = tambahVendor(db, {});
    const hasil = createVendorsRepository(db).findPublicById(id);
    assert.equal(hasil.address, null);
    assert.equal(hasil.description, null);
  });

  test(`${label}: vendor tidak layak publik mengembalikan null`, async (t) => {
    const db = await buat(t);
    const repo = createVendorsRepository(db);
    const tersembunyi = [
      tambahVendor(db, { status: "PENDING" }),
      tambahVendor(db, { status: "REJECTED" }),
      tambahVendor(db, { status: "SUSPENDED" }),
      tambahVendor(db, { statusAkun: "SUSPENDED" }), // pemilik disuspend
      tambahVendor(db, { role: "STUDENT" }), // peran pemilik bukan VENDOR
      tambahVendor(db, { role: "ADMIN" }),
    ];
    for (const id of tersembunyi) assert.equal(repo.findPublicById(id), null, `vendor ${id}`);
  });

  test(`${label}: ID tidak ada atau tidak valid mengembalikan null`, async (t) => {
    const db = await buat(t);
    tambahVendor(db, {});
    const repo = createVendorsRepository(db);
    for (const id of [9999, 0, -1, 1.5, NaN, Infinity, "1", null, undefined, {}, [], 2 ** 53]) {
      assert.equal(repo.findPublicById(id), null, String(id));
    }
  });

  test(`${label}: tidak membuka transaksi`, async (t) => {
    const db = await buat(t);
    const id = tambahVendor(db, {});
    createVendorsRepository(db).findPublicById(id);
    assert.equal(db.isTransaction, false);
    tambahUser(db, {});
  });
}
