-- Kandidat v2. Runner membungkus perubahan dalam satu transaksi.
ALTER TABLE vendors ADD COLUMN review_revision    INTEGER NOT NULL DEFAULT 1 CHECK (
    typeof(review_revision) = 'integer' AND review_revision BETWEEN 1 AND 9007199254740991
  );

-- AV39: revision dimulai dari 1; ID vendor yang sudah terpakai tidak dapat dipakai ulang.
-- BEFORE mencegah REPLACE pada ID yang sama, termasuk dalam INSERT multi-baris.
CREATE TRIGGER IF NOT EXISTS trg_vendors_review_insert_guard
BEFORE INSERT ON vendors
WHEN NEW.review_revision IS NOT 1
  OR EXISTS (SELECT 1 FROM vendors WHERE vendor_id = NEW.vendor_id)
BEGIN
  SELECT RAISE(ABORT, 'AV39: vendor baru harus memakai ID baru dan revisi 1');
END;

-- Setelah alokasi ROWID, seq masih menyimpan high-water mark sebelum statement.
CREATE TRIGGER IF NOT EXISTS trg_vendors_review_id_reuse
AFTER INSERT ON vendors
WHEN NEW.vendor_id <= COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'vendors'), 0)
BEGIN
  SELECT RAISE(ABORT, 'AV39: ID vendor tidak boleh digunakan ulang');
END;

-- Trigger internal menulis tepat +1. Jalur SQL yang sama hanya dapat maju satu
-- langkah; reset, lompatan, overflow, dan perubahan identitas ditolak.
CREATE TRIGGER IF NOT EXISTS trg_vendors_review_update_guard
BEFORE UPDATE ON vendors
WHEN NEW.vendor_id IS NOT OLD.vendor_id
  OR (
    NEW.review_revision IS NOT OLD.review_revision AND (
      typeof(NEW.review_revision) <> 'integer'
      OR NEW.review_revision > 9007199254740991
      OR NEW.review_revision IS NOT OLD.review_revision + 1
    )
  )
BEGIN
  SELECT RAISE(ABORT, 'AV39: identitas atau kenaikan revisi vendor tidak sah');
END;

CREATE TRIGGER IF NOT EXISTS trg_vendors_review_revision
AFTER UPDATE OF user_id, nama_vendor, alamat, deskripsi, bukti_supplier,
  status_verifikasi, verified_by, verified_at ON vendors
WHEN NEW.review_revision IS OLD.review_revision AND (
  NEW.user_id IS NOT OLD.user_id
  OR NEW.nama_vendor COLLATE BINARY IS NOT OLD.nama_vendor
  OR NEW.alamat COLLATE BINARY IS NOT OLD.alamat
  OR NEW.deskripsi COLLATE BINARY IS NOT OLD.deskripsi
  OR NEW.bukti_supplier COLLATE BINARY IS NOT OLD.bukti_supplier
  OR NEW.status_verifikasi COLLATE BINARY IS NOT OLD.status_verifikasi
  OR NEW.verified_by IS NOT OLD.verified_by
  OR NEW.verified_at COLLATE BINARY IS NOT OLD.verified_at
)
BEGIN
  UPDATE vendors SET review_revision = review_revision + 1 WHERE vendor_id = NEW.vendor_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_users_vendor_review_revision
AFTER UPDATE OF role, status_akun, nama, email, no_hp ON users
WHEN NEW.role COLLATE BINARY IS NOT OLD.role
  OR NEW.status_akun COLLATE BINARY IS NOT OLD.status_akun
  OR NEW.nama COLLATE BINARY IS NOT OLD.nama
  OR NEW.email COLLATE BINARY IS NOT OLD.email
  OR NEW.no_hp COLLATE BINARY IS NOT OLD.no_hp
BEGIN
  UPDATE vendors SET review_revision = review_revision + 1 WHERE user_id = NEW.user_id;
END;

-- REPLACE pada primary key pemilik bisa melewati trigger UPDATE. Gunakan UPDATE.
CREATE TRIGGER IF NOT EXISTS trg_users_vendor_review_insert_guard
BEFORE INSERT ON users
WHEN EXISTS (SELECT 1 FROM vendors WHERE user_id = NEW.user_id)
BEGIN
  SELECT RAISE(ABORT, 'AV39: record pemilik vendor harus diubah melalui UPDATE');
END;

-- Cakup juga assignment pada alias rowid dan UPDATE OR REPLACE.
CREATE TRIGGER IF NOT EXISTS trg_users_vendor_review_identity_guard
BEFORE UPDATE ON users
WHEN NEW.user_id IS NOT OLD.user_id
  AND EXISTS (SELECT 1 FROM vendors WHERE user_id IN (OLD.user_id, NEW.user_id))
BEGIN
  SELECT RAISE(ABORT, 'AV39: ID akun yang terhubung ke vendor tidak boleh diubah');
END;
