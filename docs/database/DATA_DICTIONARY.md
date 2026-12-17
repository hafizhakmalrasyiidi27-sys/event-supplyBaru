# Kamus Data Database Event Supply (skema versi 1)

Dibuat dari `backend/database/schema.sql` yang aktual (`PRAGMA user_version = 1`), 14 tabel. Jika skema berubah, dokumen ini harus diperbarui bersama migrasinya. Waktu memakai UTC ISO 8601 (`YYYY-MM-DDTHH:MM:SSZ`). Uang berupa bilangan bulat (rupiah).

Lihat juga: [ERD](ERD.md) dan `backend/database/README.md` (migrasi dan cadangan).

## Daftar tabel

| Tabel | Fungsi |
|---|---|
| `users` | Akun semua pengguna (mahasiswa, vendor, admin). Satu baris satu akun. |
| `categories` | Kategori produk (misalnya Konsumsi, Dekorasi). |
| `vendors` | Profil vendor. Satu akun VENDOR punya paling banyak satu profil. Status verifikasi menentukan apakah produknya tampil di katalog publik. |
| `products` | Listing produk. Satu listing punya satu `transaction_type` (PURCHASE, RENTAL, atau SERVICE). |
| `price_tiers` | Harga bertingkat per produk berdasarkan rentang jumlah (untuk mekanisme TIERED). |
| `sessions` | Sesi login berbasis token opaque. Yang disimpan hanya hash token. |
| `activity_logs` | Catatan aktivitas keamanan dan audit (login, logout, dan sebagainya). Tidak berisi password atau token. |
| `procurement_lists` | Daftar pengadaan (keranjang event) milik satu mahasiswa. |
| `procurement_items` | Item dalam daftar pengadaan. Untuk produk RENTAL boleh memuat tanggal sewa, untuk SERVICE boleh memuat jadwal jasa. |
| `orders` | Satu order per vendor per daftar pengadaan. Daftar yang berisi produk dari beberapa vendor dipecah menjadi beberapa order. |
| `order_items` | Item order. Menyimpan snapshot nama, satuan, mekanisme, tipe transaksi, dan harga saat order dibuat, serta data sewa, jadwal jasa, dan status stok. |
| `quotations` | Penawaran harga vendor untuk item RFQ. Paling banyak satu penawaran ACCEPTED per item. |
| `order_status_histories` | Riwayat perubahan status order. Append-only: tidak boleh diubah atau dihapus. |
| `reviews` | Ulasan mahasiswa untuk satu order (rating 1-5). Satu order satu ulasan. |

## `users`

Akun semua pengguna (mahasiswa, vendor, admin). Satu baris satu akun.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `user_id` | INTEGER | ya |  | PK |  |
| `nama` | TEXT | ya |  |  |  |
| `email` | TEXT | ya |  | unik | Unik tanpa membedakan huruf besar/kecil. |
| `password_hash` | TEXT | ya |  |  | Hash scrypt. Jangan pernah dikembalikan lewat API atau dicatat di log. |
| `no_hp` | TEXT | tidak |  |  |  |
| `role` | TEXT | ya |  |  | ADMIN, VENDOR, atau STUDENT. |
| `status_akun` | TEXT | ya | 'ACTIVE' |  | ACTIVE atau SUSPENDED. |
| `created_at` | TEXT | ya | waktu UTC sekarang |  | Waktu UTC ISO 8601. |
| `last_login_at` | TEXT | tidak |  |  |  |

## `categories`

Kategori produk (misalnya Konsumsi, Dekorasi).

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `category_id` | INTEGER | ya |  | PK |  |
| `nama` | TEXT | ya |  | unik |  |
| `deskripsi` | TEXT | tidak |  |  |  |

## `vendors`

Profil vendor. Satu akun VENDOR punya paling banyak satu profil. Status verifikasi menentukan apakah produknya tampil di katalog publik.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `vendor_id` | INTEGER | ya |  | PK |  |
| `user_id` | INTEGER | ya |  | FK ke `users.user_id`, unik |  |
| `nama_vendor` | TEXT | ya |  |  |  |
| `alamat` | TEXT | tidak |  |  |  |
| `deskripsi` | TEXT | tidak |  |  |  |
| `status_verifikasi` | TEXT | ya | 'PENDING' |  | PENDING, VERIFIED, REJECTED, atau SUSPENDED. |
| `bukti_supplier` | TEXT | tidak |  |  |  |
| `verified_by` | INTEGER | tidak |  | FK ke `users.user_id` | Admin yang memverifikasi. |
| `verified_at` | TEXT | tidak |  |  |  |

## `products`

Listing produk. Satu listing punya satu `transaction_type` (PURCHASE, RENTAL, atau SERVICE).

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `product_id` | INTEGER | ya |  | PK |  |
| `vendor_id` | INTEGER | ya |  | FK ke `vendors.vendor_id` |  |
| `category_id` | INTEGER | ya |  | FK ke `categories.category_id` |  |
| `nama` | TEXT | ya |  |  |  |
| `spesifikasi` | TEXT | tidak |  |  |  |
| `satuan` | TEXT | ya |  |  |  |
| `mekanisme` | TEXT | ya |  |  | TIERED (harga bertingkat) atau RFQ (minta penawaran). |
| `jenis` | TEXT | ya |  |  | GOODS (barang) atau SERVICE (jasa). |
| `min_order` | INTEGER | ya | 1 |  |  |
| `harga_mulai` | INTEGER | tidak |  |  |  |
| `stok` | INTEGER | tidak |  |  | Barang: wajib angka >= 0 (untuk RENTAL berarti kapasitas fisik). Jasa: wajib NULL. |
| `is_active` | INTEGER | ya | 1 |  | 1 aktif, 0 tidak aktif. |
| `updated_at` | TEXT | ya | waktu UTC sekarang |  |  |
| `transaction_type` | TEXT | tidak |  |  | PURCHASE / RENTAL / SERVICE. PURCHASE dan RENTAL hanya untuk jenis GOODS, SERVICE hanya untuk jenis SERVICE. Wajib untuk produk baru; NULL hanya untuk data lama yang belum diklasifikasi (ambigu, tidak ditebak) dan boleh diisi satu kali. Setelah ditentukan tidak boleh berganti atau dikosongkan (immutable): untuk tipe lain, buat listing baru dan nonaktifkan yang lama (`is_active = 0`). |
| `rental_price_unit` | TEXT | tidak |  |  | Satuan harga sewa. Satu-satunya nilai pada MVP: DAY. Wajib DAY untuk RENTAL, harus NULL untuk tipe lain. |

Trigger: `trg_products_tipe_tetap`, `trg_products_tipe_wajib`.

## `price_tiers`

Harga bertingkat per produk berdasarkan rentang jumlah (untuk mekanisme TIERED).

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `tier_id` | INTEGER | ya |  | PK |  |
| `product_id` | INTEGER | ya |  | FK ke `products.product_id` |  |
| `min_qty` | INTEGER | ya |  |  |  |
| `max_qty` | INTEGER | tidak |  |  | NULL berarti tanpa batas atas. |
| `harga_satuan` | INTEGER | ya |  |  |  |

Aturan unik: unik gabungan (product_id, min_qty).

## `sessions`

Sesi login berbasis token opaque. Yang disimpan hanya hash token.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `session_id` | INTEGER | ya |  | PK |  |
| `user_id` | INTEGER | ya |  | FK ke `users.user_id` |  |
| `token_hash` | TEXT | ya |  | unik | SHA-256 heksadesimal huruf kecil 64 karakter. Token asli tidak disimpan. |
| `purpose` | TEXT | ya |  |  | LOGIN atau RESET. |
| `expires_at` | TEXT | ya |  |  | Waktu UTC ISO 8601. |
| `revoked_at` | TEXT | tidak |  |  | Diisi saat logout atau pencabutan sesi. |

## `activity_logs`

Catatan aktivitas keamanan dan audit (login, logout, dan sebagainya). Tidak berisi password atau token.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `log_id` | INTEGER | ya |  | PK |  |
| `actor_id` | INTEGER | tidak |  | FK ke `users.user_id` | Pelaku. NULL bila tidak ada akun (misalnya login gagal). |
| `target_user_id` | INTEGER | tidak |  | FK ke `users.user_id` |  |
| `action` | TEXT | ya |  |  |  |
| `result` | TEXT | ya |  |  |  |
| `created_at` | TEXT | ya | waktu UTC sekarang |  |  |

## `procurement_lists`

Daftar pengadaan (keranjang event) milik satu mahasiswa.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `list_id` | INTEGER | ya |  | PK |  |
| `user_id` | INTEGER | ya |  | FK ke `users.user_id` |  |
| `nama_event` | TEXT | ya |  |  |  |
| `organisasi` | TEXT | tidak |  |  |  |
| `tanggal_event` | TEXT | tidak |  |  |  |
| `lokasi` | TEXT | tidak |  |  |  |
| `anggaran` | INTEGER | tidak |  |  |  |
| `status` | TEXT | ya | 'DRAFT' |  | DRAFT atau SUBMITTED. |

## `procurement_items`

Item dalam daftar pengadaan. Untuk produk RENTAL boleh memuat tanggal sewa, untuk SERVICE boleh memuat jadwal jasa.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `item_id` | INTEGER | ya |  | PK |  |
| `list_id` | INTEGER | ya |  | FK ke `procurement_lists.list_id` |  |
| `product_id` | INTEGER | ya |  | FK ke `products.product_id` |  |
| `qty` | INTEGER | ya |  |  |  |
| `spesifikasi_custom` | TEXT | tidak |  |  |  |
| `estimasi_harga_satuan` | INTEGER | tidak |  |  |  |
| `rental_start_date` | TEXT | tidak |  |  | Tanggal mulai sewa `YYYY-MM-DD` (inklusif). Hanya untuk produk RENTAL. Berpasangan dengan `rental_end_date`. |
| `rental_end_date` | TEXT | tidak |  |  | Tanggal akhir sewa `YYYY-MM-DD` (eksklusif). Harus setelah tanggal mulai (minimal 1 hari). |
| `service_scheduled_at` | TEXT | tidak |  |  | Jadwal jasa. UTC ISO 8601 ketat: `YYYY-MM-DDTHH:MM:SSZ` atau dengan tepat tiga digit milidetik, tanpa NUL tertanam. Hanya untuk produk SERVICE. |

Trigger: `trg_procurement_items_jadwal_insert`, `trg_procurement_items_jadwal_update`.

## `orders`

Satu order per vendor per daftar pengadaan. Daftar yang berisi produk dari beberapa vendor dipecah menjadi beberapa order.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `order_id` | INTEGER | ya |  | PK |  |
| `list_id` | INTEGER | ya |  | FK ke `procurement_lists.list_id` |  |
| `vendor_id` | INTEGER | ya |  | FK ke `vendors.vendor_id` |  |
| `kode_order` | TEXT | ya |  | unik |  |
| `status` | TEXT | ya | 'PENDING' |  | PENDING, WAITING_QUOTE, CONFIRMED, PROCESSING, COMPLETED, REJECTED, CANCELLED. |
| `total_harga` | INTEGER | tidak |  |  |  |
| `tanggal_dibutuhkan` | TEXT | tidak |  |  | Tanggal kebutuhan event secara umum. Tanggal sewa dan jadwal jasa per item yang utama. |
| `created_at` | TEXT | ya | waktu UTC sekarang |  |  |
| `confirmed_at` | TEXT | tidak |  |  |  |
| `completed_at` | TEXT | tidak |  |  |  |
| `deleted_at` | TEXT | tidak |  |  | Penanda hapus lunak. Tidak boleh dipakai untuk menghindari aturan reservasi atau pemulihan stok. |

Aturan unik: unik gabungan (list_id, vendor_id).

## `order_items`

Item order. Menyimpan snapshot nama, satuan, mekanisme, tipe transaksi, dan harga saat order dibuat, serta data sewa, jadwal jasa, dan status stok.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `order_item_id` | INTEGER | ya |  | PK |  |
| `order_id` | INTEGER | ya |  | FK ke `orders.order_id` |  |
| `product_id` | INTEGER | ya |  | FK ke `products.product_id` |  |
| `qty` | INTEGER | ya |  |  |  |
| `spesifikasi` | TEXT | tidak |  |  |  |
| `nama_produk_snapshot` | TEXT | ya |  |  | Salinan nama produk saat order dibuat. |
| `satuan_snapshot` | TEXT | ya |  |  | Salinan satuan saat order dibuat. |
| `mekanisme_snapshot` | TEXT | ya |  |  | Salinan mekanisme (TIERED/RFQ) saat order dibuat. |
| `harga_satuan` | INTEGER | tidak |  |  |  |
| `subtotal` | INTEGER | tidak |  |  |  |
| `rental_start_date` | TEXT | tidak |  |  | Tanggal mulai sewa (inklusif). Wajib untuk RENTAL, NULL untuk tipe lain. |
| `rental_end_date` | TEXT | tidak |  |  | Tanggal akhir sewa (eksklusif). |
| `rental_days` | INTEGER | tidak |  |  | Durasi sewa hari. Wajib sama dengan selisih tanggal akhir dan mulai, minimal 1. Dihitung backend. |
| `service_scheduled_at` | TEXT | tidak |  |  | Jadwal jasa (UTC ISO 8601 ketat). Hanya untuk SERVICE, opsional. |
| `stock_state` | TEXT | tidak |  |  | Hanya PURCHASE: NOT_APPLIED, DEDUCTED, atau RESTORED. NULL untuk RENTAL dan SERVICE. |
| `rental_price_unit_snapshot` | TEXT | tidak |  |  | Salinan satuan harga sewa. DAY untuk RENTAL, NULL untuk tipe lain. |
| `transaction_type_snapshot` | TEXT | tidak |  |  | Tipe transaksi saat order dibuat. Wajib untuk item baru dan harus sama dengan tipe produk. Tidak bisa diubah atau dikosongkan setelah ditetapkan. NULL hanya untuk item lama yang belum direkonsiliasi. |

Trigger: `trg_order_items_snapshot_sesuai_produk_insert`, `trg_order_items_snapshot_sesuai_produk_update`, `trg_order_items_snapshot_tetap`, `trg_order_items_snapshot_wajib`.

## `quotations`

Penawaran harga vendor untuk item RFQ. Paling banyak satu penawaran ACCEPTED per item.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `quotation_id` | INTEGER | ya |  | PK |  |
| `order_item_id` | INTEGER | ya |  | FK ke `order_items.order_item_id` |  |
| `harga_satuan` | INTEGER | ya |  |  |  |
| `catatan` | TEXT | tidak |  |  |  |
| `berlaku_sampai` | TEXT | ya |  |  |  |
| `status` | TEXT | ya | 'OFFERED' |  | OFFERED, ACCEPTED, REJECTED, EXPIRED, atau SUPERSEDED. |
| `created_at` | TEXT | ya | waktu UTC sekarang |  |  |

Aturan unik: unik parsial pada (order_item_id) hanya saat status = 'ACCEPTED'.

## `order_status_histories`

Riwayat perubahan status order. Append-only: tidak boleh diubah atau dihapus.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `history_id` | INTEGER | ya |  | PK |  |
| `order_id` | INTEGER | ya |  | FK ke `orders.order_id` |  |
| `changed_by` | INTEGER | ya |  | FK ke `users.user_id` | Pengguna yang mengubah status. |
| `status_baru` | TEXT | ya |  |  |  |
| `catatan` | TEXT | tidak |  |  |  |
| `changed_at` | TEXT | ya | waktu UTC sekarang |  |  |

Trigger: `trg_status_histories_no_delete`, `trg_status_histories_no_update`.

## `reviews`

Ulasan mahasiswa untuk satu order (rating 1-5). Satu order satu ulasan.

| Kolom | Tipe | Wajib | Default | Kunci | Keterangan |
|---|---|---|---|---|---|
| `review_id` | INTEGER | ya |  | PK |  |
| `order_id` | INTEGER | ya |  | FK ke `orders.order_id`, unik |  |
| `rating` | INTEGER | ya |  |  | 1 sampai 5. |
| `komentar` | TEXT | tidak |  |  |  |
| `created_at` | TEXT | ya | waktu UTC sekarang |  |  |

## Aturan lintas kolom (CHECK dan trigger)

| Aturan | Tabel | Penjelasan |
|---|---|---|
| Tipe sesuai jenis | `products` | PURCHASE atau RENTAL hanya untuk GOODS, SERVICE hanya untuk SERVICE. |
| Stok sesuai jenis | `products` | GOODS wajib stok >= 0, SERVICE wajib stok NULL. |
| Tipe wajib untuk produk baru | `products` | Trigger `trg_products_tipe_wajib` menolak INSERT tanpa `transaction_type`. Baris lama tidak disentuh. |
| Tipe immutable | `products` | Trigger `trg_products_tipe_tetap`: NULL boleh diisi satu kali (rekonsiliasi data lama), setelah itu tidak boleh berganti atau dikosongkan. |
| Satuan harga sewa | `products` | `rental_price_unit` = DAY tepat bila tipe RENTAL, selain itu NULL. |
| Pasangan tanggal sewa | `procurement_items`, `order_items` | Mulai dan akhir diisi bersamaan, tanggal kalender asli (`YYYY-MM-DD`), akhir setelah mulai. |
| Jadwal sesuai tipe produk | `procurement_items` | Tanggal sewa hanya untuk produk RENTAL, jadwal jasa hanya untuk SERVICE (trigger `trg_procurement_items_jadwal_*`). |
| Jadwal jasa ketat | `procurement_items`, `order_items` | UTC ISO 8601: `Z` wajib, jam 00-23, kalender valid, tanpa milidetik atau tepat tiga digit, tanpa karakter NUL tertanam atau karakter tambahan. |
| Blok per tipe | `order_items` | PURCHASE: `stock_state` wajib, tanpa data sewa atau jadwal. RENTAL: tanggal, `rental_days`, dan satuan DAY wajib, `stock_state` NULL. SERVICE: tanpa data sewa dan `stock_state`. Item lama (snapshot NULL): semua kolom baru NULL. |
| Snapshot wajib dan sesuai produk | `order_items` | Item baru wajib punya snapshot yang sama dengan tipe produk (trigger `trg_order_items_snapshot_wajib`, `..._sesuai_produk_insert`, `..._sesuai_produk_update`). |
| Snapshot tidak berubah | `order_items` | Setelah ditetapkan tidak boleh diubah atau dikosongkan (`trg_order_items_snapshot_tetap`). Item lama boleh direkonsiliasi satu kali ke tipe produknya. |
| Satu penawaran ACCEPTED | `quotations` | Indeks unik parsial `ux_quotations_satu_accepted`. |
| Riwayat append-only | `order_status_histories` | Trigger menolak UPDATE dan DELETE. |

## Catatan data lama

Produk dan item order yang dibuat sebelum migrasi versi 1 punya kolom baru NULL. Itu sengaja: tipe transaksi data lama tidak ditebak. Produk yang belum diklasifikasi tidak boleh tampil di katalog publik (aturan katalog ada di PR berikutnya).
