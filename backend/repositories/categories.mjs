// Repository kategori untuk katalog publik (kontrak Marketplace API, Section 8).
// Hanya membaca. Tidak membuka transaksi, jadi aman dipanggil di dalam
// withReadSnapshot milik service.

export function createCategoriesRepository(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("Repository membutuhkan instance database");
  }

  // Kategori adalah data master publik, termasuk yang belum punya produk.
  // Urut nama tanpa membedakan huruf besar/kecil (ASCII), lalu ID.
  const daftar = db.prepare(
    `SELECT category_id AS id, nama AS name, deskripsi AS description
     FROM categories
     ORDER BY nama COLLATE NOCASE ASC, category_id ASC`
  );

  function listPublic() {
    return daftar.all().map((baris) => ({
      id: baris.id,
      name: baris.name,
      description: baris.description,
    }));
  }

  return Object.freeze({ listPublic });
}
