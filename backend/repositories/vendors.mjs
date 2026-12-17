// Repository vendor untuk profil publik (kontrak Marketplace API, Section 8).
// Hanya membaca dan tanpa transaksi sendiri.

function idValid(nilai) {
  return Number.isSafeInteger(nilai) && nilai > 0;
}

export function createVendorsRepository(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("Repository membutuhkan instance database");
  }

  // Profil publik hanya untuk vendor VERIFIED milik akun ACTIVE berperan VENDOR.
  // Tidak mensyaratkan produk aktif. Kolom pribadi (user_id, email, bukti_supplier,
  // verified_by, dst.) sengaja tidak dipilih.
  const cari = db.prepare(
    `SELECT v.vendor_id         AS id,
            v.nama_vendor       AS name,
            v.alamat            AS address,
            v.deskripsi         AS description,
            v.status_verifikasi AS verificationStatus
     FROM vendors v
     JOIN users u ON u.user_id = v.user_id
     WHERE v.vendor_id = ?
       AND v.status_verifikasi = 'VERIFIED'
       AND u.status_akun = 'ACTIVE'
       AND u.role = 'VENDOR'`
  );

  function findPublicById(vendorId) {
    if (!idValid(vendorId)) return null;
    const baris = cari.get(vendorId);
    if (!baris) return null;
    return {
      id: baris.id,
      name: baris.name,
      address: baris.address,
      description: baris.description,
      verificationStatus: baris.verificationStatus,
    };
  }

  return Object.freeze({ findPublicById });
}
