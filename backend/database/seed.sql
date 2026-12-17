INSERT OR IGNORE INTO categories (nama, deskripsi) VALUES
  ('Konsumsi',           'Makanan, minuman, dan snack untuk acara'),
  ('Dekorasi',           'Backdrop, bunga, balon, dan penataan panggung'),
  ('Seminar Kit',        'Paket peserta seperti tas, notebook, dan pulpen'),
  ('Dokumentasi',        'Jasa foto, video, dan live streaming'),
  ('Perlengkapan Acara', 'Banner, ID card, lanyard, dan cetak'),
  ('Sewa Alat',          'Sewa sound system, proyektor, dan tenda');

INSERT OR IGNORE INTO vendors
  (user_id, nama_vendor, alamat, deskripsi, status_verifikasi, bukti_supplier, verified_by, verified_at)
SELECT u.user_id, 'CV Maju Bersama', 'Jl. Contoh No. 1, Surabaya',
       'Vendor demo (data fiktif)', 'VERIFIED', 'bukti-demo.pdf',
       (SELECT user_id FROM users WHERE email = 'admin@example.com'),
       '2026-12-01T00:00:00Z'
FROM users u
WHERE u.email = 'vendor.verified@example.com';

INSERT OR IGNORE INTO vendors
  (user_id, nama_vendor, alamat, deskripsi, status_verifikasi)
SELECT u.user_id, 'Toko Baru Menunggu', 'Jl. Contoh No. 2, Surabaya',
       'Vendor demo menunggu verifikasi (data fiktif)', 'PENDING'
FROM users u
WHERE u.email = 'vendor.pending@example.com';

INSERT INTO products
  (vendor_id, category_id, nama, spesifikasi, satuan, mekanisme, jenis, transaction_type,
   min_order, harga_mulai, stok, is_active, moderation_status)
SELECT v.vendor_id, c.category_id, 'Seminar Kit Basic', 'Tas, notebook, pulpen',
       'paket', 'TIERED', 'GOODS', 'PURCHASE', 1, 11000, 5000, 0, 'REVIEW_REQUIRED'
FROM vendors v
JOIN users u ON u.user_id = v.user_id
JOIN categories c ON c.nama = 'Seminar Kit'
WHERE u.email = 'vendor.verified@example.com'
  AND NOT EXISTS (SELECT 1 FROM products p WHERE p.vendor_id = v.vendor_id AND p.nama = 'Seminar Kit Basic');

INSERT INTO products
  (vendor_id, category_id, nama, spesifikasi, satuan, mekanisme, jenis, transaction_type,
   min_order, harga_mulai, stok, is_active, moderation_status)
SELECT v.vendor_id, c.category_id, 'Nasi Box Ayam', 'Nasi, ayam, sayur, air mineral',
       'box', 'TIERED', 'GOODS', 'PURCHASE', 20, 22000, 2000, 0, 'REVIEW_REQUIRED'
FROM vendors v
JOIN users u ON u.user_id = v.user_id
JOIN categories c ON c.nama = 'Konsumsi'
WHERE u.email = 'vendor.verified@example.com'
  AND NOT EXISTS (SELECT 1 FROM products p WHERE p.vendor_id = v.vendor_id AND p.nama = 'Nasi Box Ayam');

INSERT INTO products
  (vendor_id, category_id, nama, spesifikasi, satuan, mekanisme, jenis, transaction_type,
   min_order, harga_mulai, stok, is_active, moderation_status)
SELECT v.vendor_id, c.category_id, 'Jasa Foto Acara', 'Fotografer, durasi dan paket dinegosiasikan',
       'paket', 'RFQ', 'SERVICE', 'SERVICE', 1, NULL, NULL, 0, 'REVIEW_REQUIRED'
FROM vendors v
JOIN users u ON u.user_id = v.user_id
JOIN categories c ON c.nama = 'Dokumentasi'
WHERE u.email = 'vendor.verified@example.com'
  AND NOT EXISTS (SELECT 1 FROM products p WHERE p.vendor_id = v.vendor_id AND p.nama = 'Jasa Foto Acara');

-- Pemetaan eksplisit untuk produk demo yang jenis transaksinya diketahui.
-- Hanya menyentuh produk milik akun vendor demo (vendor.verified@example.com),
-- bukan produk vendor lain yang kebetulan bernama sama. Nama yang muncul lebih
-- dari satu kali pada vendor demo dianggap ambigu dan dilewati. Hanya mengisi yang
-- masih kosong, jadi aman untuk database lama hasil migrasi.
UPDATE products SET transaction_type = 'PURCHASE'
WHERE transaction_type IS NULL AND jenis = 'GOODS'
  AND nama IN ('Seminar Kit Basic', 'Nasi Box Ayam')
  AND (SELECT COUNT(*) FROM products k WHERE k.vendor_id = products.vendor_id AND k.nama = products.nama) = 1
  AND vendor_id = (SELECT v.vendor_id FROM vendors v JOIN users u ON u.user_id = v.user_id
                   WHERE u.email = 'vendor.verified@example.com');

UPDATE products SET transaction_type = 'SERVICE'
WHERE transaction_type IS NULL AND jenis = 'SERVICE' AND nama = 'Jasa Foto Acara'
  AND (SELECT COUNT(*) FROM products k WHERE k.vendor_id = products.vendor_id AND k.nama = products.nama) = 1
  AND vendor_id = (SELECT v.vendor_id FROM vendors v JOIN users u ON u.user_id = v.user_id
                   WHERE u.email = 'vendor.verified@example.com');

-- Tier harga bawaan hanya untuk produk PURCHASE TIERED milik vendor demo yang belum
-- punya tier sama sekali. Konfigurasi harga yang sudah ada tidak pernah ditambah atau diubah.
WITH demo_produk AS (
  SELECT p.product_id, p.nama
  FROM products p
  JOIN vendors v ON v.vendor_id = p.vendor_id
  JOIN users u ON u.user_id = v.user_id
  WHERE u.email = 'vendor.verified@example.com' AND p.transaction_type = 'PURCHASE'
    AND p.jenis = 'GOODS' AND p.mekanisme = 'TIERED'
    AND (SELECT COUNT(*) FROM products k WHERE k.vendor_id = p.vendor_id AND k.nama = p.nama) = 1
    AND NOT EXISTS (SELECT 1 FROM price_tiers t WHERE t.product_id = p.product_id)
)
INSERT OR IGNORE INTO price_tiers (product_id, min_qty, max_qty, harga_satuan)
SELECT product_id, 1, 49, 15000 FROM demo_produk WHERE nama = 'Seminar Kit Basic'
UNION ALL
SELECT product_id, 50, 99, 13000 FROM demo_produk WHERE nama = 'Seminar Kit Basic'
UNION ALL
SELECT product_id, 100, NULL, 11000 FROM demo_produk WHERE nama = 'Seminar Kit Basic'
UNION ALL
SELECT product_id, 20, 99, 25000 FROM demo_produk WHERE nama = 'Nasi Box Ayam'
UNION ALL
SELECT product_id, 100, NULL, 22000 FROM demo_produk WHERE nama = 'Nasi Box Ayam';

-- Nama yang sudah ada pada vendor demo tetap dibiarkan, termasuk baris lama
-- yang belum punya tipe transaksi. Nama saja tidak membuktikan bahwa itu RENTAL.
INSERT INTO products
  (vendor_id, category_id, nama, spesifikasi, satuan, mekanisme, jenis,
   transaction_type, rental_price_unit, min_order, harga_mulai, stok, is_active, moderation_status)
SELECT v.vendor_id, c.category_id, 'Sewa Sound System', 'Paket sound system',
       'unit', 'TIERED', 'GOODS', 'RENTAL', 'DAY', 1, 150000, 10, 0, 'REVIEW_REQUIRED'
FROM vendors v
JOIN users u ON u.user_id = v.user_id
JOIN categories c ON c.nama = 'Sewa Alat'
WHERE u.email = 'vendor.verified@example.com'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.vendor_id = v.vendor_id AND p.nama = 'Sewa Sound System'
  );

WITH demo_sewa AS (
  SELECT p.product_id
  FROM products p
  JOIN vendors v ON v.vendor_id = p.vendor_id
  JOIN users u ON u.user_id = v.user_id
  WHERE u.email = 'vendor.verified@example.com' AND p.nama = 'Sewa Sound System'
    AND p.transaction_type = 'RENTAL' AND p.jenis = 'GOODS'
    AND p.mekanisme = 'TIERED' AND p.rental_price_unit = 'DAY'
    AND (SELECT COUNT(*) FROM products k WHERE k.vendor_id = p.vendor_id AND k.nama = p.nama) = 1
    AND NOT EXISTS (SELECT 1 FROM price_tiers t WHERE t.product_id = p.product_id)
)
INSERT INTO price_tiers (product_id, min_qty, max_qty, harga_satuan)
SELECT product_id, 1, 4, 150000 FROM demo_sewa
UNION ALL
SELECT product_id, 5, NULL, 135000 FROM demo_sewa;
