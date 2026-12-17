# Database Event Supply

SQLite, dijalankan lewat `node:sqlite` (Node.js 22.16 atau lebih baru, karena cadangan migrasi memakai `backup()` dan `location()`).

## Cara membuat database dari nol

Jalankan dari folder `backend`, satu per baris:

1. Buat file `backend/.env` berisi `DEMO_PASSWORD=` lalu isi password demo pilihan sendiri (file ini tidak masuk Git).
2. `node database/init.mjs` membuat 14 tabel pada database baru, atau menaikkan database lama lewat migrasi (lihat bagian Migrasi).
3. `node database/seed-users.mjs` membuat akun demo. Jalankan SEBELUM seed.mjs. Skrip ini bukan alat rotasi: mengganti `DEMO_PASSWORD` atau menjalankannya ulang tidak mengubah password akun yang sudah ada (lihat "Rotasi password demo lama").
4. `node database/seed.mjs` mengisi kategori, vendor, produk, dan tier harga.
5. `node database/check.mjs` menampilkan daftar tabel (harus 14).

Semua skrip aman dijalankan berulang.

## Migrasi

Versi struktur disimpan di `PRAGMA user_version` (tidak ada tabel tambahan, jadi tabel tetap 14).

- Database kosong dibuat dari `schema.sql` lalu diberi versi terbaru.
- Database lama dinaikkan oleh `node database/init.mjs`. Sebelum mengubah apa pun, runner membuat cadangan di folder yang sama, bernama `event_supply.pra-migrasi-v<versi>-<waktu>.db`, memakai `backup()` bawaan SQLite (aman untuk mode WAL). Cadangan tidak pernah ditimpa.
- Tiap migrasi berjalan dalam satu transaksi bersama kenaikan `user_version`. Kalau gagal, semuanya dibatalkan.
- Database dengan versi lebih baru dari kode ditolak.
- Tidak ada penghapusan atau reset data otomatis. Data lama dipertahankan.
- Daftar migrasi ada di `database/migrate.mjs`, berkas SQL-nya di `database/migrations/`. `schema.sql` harus selalu sama dengan hasil semua migrasi; tes membuktikannya.
- `database/test-fixtures/schema-v0.sql` adalah salinan struktur sebelum migrasi pertama, dipakai tes. Jangan diubah.

### Keamanan operasional migrasi

1. **Hentikan server backend dan semua proses lain yang menulis ke database sebelum menjalankan `init.mjs`** (server `npm run dev`, skrip seed, atau alat lain yang membuka `event_supply.db`). Migrasi mengubah struktur tabel; penulis lain yang masih hidup bisa membuat cadangan atau hasil migrasi tidak konsisten, atau gagal karena database terkunci.
2. Jalankan `node database/init.mjs`, periksa pesan "Migrasi versi X ke Y selesai" dan lokasi cadangannya, baru jalankan server lagi.
3. **Berkas cadangan tidak boleh di-commit.** Namanya selalu berakhiran `.db`, jadi tertangkap aturan `*.db` di `.gitignore`; tes memastikan akhiran itu. Tetap cek `git status` setelah migrasi, dan jangan memakai `git add .` atau `git add -f` pada folder ini.
4. Migrasi dan seed **tidak pernah mereset database**. Kalau perlu mengulang dari nol, itu keputusan manual (lihat "Reset database lokal"). Kalau migrasi gagal, database tetap di versi lama dan cadangan masih ada.
5. Migrasi dan seed **bukan pengganti mitigasi password demo lama**. Rotasi password dilakukan lewat prosedur terpisah (lihat "Rotasi password demo lama" di bawah).

Versi 1 (tipe transaksi PURCHASE / RENTAL / SERVICE):

| Tabel | Kolom baru | Aturan |
|---|---|---|
| `products` | `transaction_type`, `rental_price_unit` | PURCHASE atau RENTAL hanya untuk `jenis` GOODS, SERVICE hanya untuk SERVICE. Produk baru wajib mengisi `transaction_type`. Produk lama boleh NULL (ambigu, jangan ditebak) dan boleh direkonsiliasi satu kali. **Setelah tipe ditentukan, listing tidak boleh berganti tipe atau dikosongkan lagi** (trigger `trg_products_tipe_tetap`). Vendor yang butuh tipe transaksi lain membuat listing baru dan menonaktifkan listing lama (`is_active = 0`). `rental_price_unit` wajib `DAY` untuk produk RENTAL dan harus NULL untuk yang lain; `DAY` satu-satunya satuan pada MVP. Merekonsiliasi produk lama ke RENTAL berarti mengisi keduanya sekaligus. |
| `procurement_items` | `rental_start_date`, `rental_end_date`, `service_scheduled_at` | Tanggal sewa `YYYY-MM-DD`, interval `[mulai, akhir)`, minimal 1 hari, hanya untuk produk RENTAL. Jadwal jasa hanya untuk SERVICE dan wajib UTC ISO 8601 ketat: `YYYY-MM-DDTHH:MM:SSZ`, atau dengan tepat tiga digit milidetik (`...SS.mmmZ`). Akhiran `Z` wajib, jam 00 sampai 23, tanggal valid menurut kalender, tanpa spasi, karakter NUL tertanam, atau karakter lain. |
| `order_items` | `transaction_type_snapshot`, `rental_price_unit_snapshot`, `rental_start_date`, `rental_end_date`, `rental_days`, `service_scheduled_at`, `stock_state` | Item baru wajib punya snapshot tipe, dan snapshot (beserta satuan harga sewa) harus sama dengan tipe produknya saat INSERT. Setelah ditetapkan, snapshot tidak bisa diubah atau dikosongkan. Item lama yang snapshot-nya NULL boleh direkonsiliasi satu kali, hanya ke tipe produknya sekarang (produk yang masih NULL ditolak). PURCHASE wajib punya `stock_state` (NOT_APPLIED, DEDUCTED, RESTORED), RENTAL dan SERVICE harus NULL. RENTAL wajib punya tanggal, `rental_days` yang sama dengan selisih tanggal, dan `rental_price_unit_snapshot = DAY`. |

Kolom baru nullable agar data lama tetap valid. Aturan "wajib untuk data baru" dijaga trigger, yang tidak menyentuh baris lama.

### Rotasi password demo lama

Rotasi adalah prosedur terpisah, bukan bagian migrasi atau seed. Mengganti `DEMO_PASSWORD` di `.env` atau menjalankan ulang `seed-users.mjs` **tidak** merotasi password akun yang sudah ada. Rotasi yang benar:

1. Memperbarui `users.password_hash` pada akun terkait dengan hash baru yang dibuat lewat modul password backend (bukan dengan mengedit `.env`).
2. Mencabut semua sesi lama akun itu (mengisi `sessions.revoked_at`) dalam transaksi yang sama dengan pembaruan hash.
3. Mencatat kejadiannya di `activity_logs` tanpa menyimpan password atau hash.
4. Dijalankan lewat skrip atau prosedur yang direview tim, saat server dihentikan.
5. Nilai password baru tidak pernah ditulis di chat, dokumentasi, kode, `.env.example`, atau log.

Pada database lokal yang tidak berisi data penting, alternatifnya adalah membuat ulang database secara manual (lihat "Reset database lokal") lalu membuat akun demo dengan password baru.

### Prosedur migrasi dan pemulihan (server dihentikan)

Dari folder `backend`, PowerShell:

1. Hentikan server backend dan proses lain yang membuka database (Ctrl+C di terminal server).
2. Jalankan `node database/init.mjs`. Untuk database lama, cadangan `event_supply.pra-migrasi-v<versi>-<waktu>.db` dibuat otomatis lebih dulu dan diperiksa (`quick_check` dan versi). Kalau pemeriksaan gagal, migrasi dibatalkan.
3. Cek pesan "Migrasi versi X ke Y selesai", lalu `node database/query.mjs "SELECT user_version FROM pragma_user_version"`.
4. `git status --short`: tidak boleh ada berkas `.db` atau cadangan yang akan di-commit.
5. Jalankan server lagi.

Memulihkan dari cadangan (hanya jika perlu, server tetap dihentikan): pindahkan dulu database yang ada ke nama lain (misalnya `Move-Item database\event_supply.db database\event_supply.sebelum-pulih.db`, jangan dihapus), lalu salin cadangan menjadi `event_supply.db` (`Copy-Item <berkas cadangan> database\event_supply.db`). Pindahkan juga `event_supply.db-wal` dan `event_supply.db-shm` bila ada. Jalankan `init.mjs` lagi untuk migrasi ulang.

Dokumentasi teknis skema: `docs/database/ERD.md` dan `docs/database/DATA_DICTIONARY.md`.

### Seed dan produk bernama sama

`seed.sql` hanya membuat, memetakan, dan memberi tier harga pada produk milik **akun vendor demo** (`vendor.verified@example.com`). Produk vendor lain yang kebetulan bernama sama (misalnya "Seminar Kit Basic") tidak disentuh sama sekali. Tier harga bawaan hanya ditambahkan ke produk demo yang belum punya tier sama sekali; konfigurasi harga yang sudah ada tidak pernah ditambah, dilengkapi, atau diubah (supaya tidak terjadi rentang yang tumpang tindih). Produk demo yang jenisnya tidak cocok dengan yang diketahui tidak dipetakan dan tidak diberi tier. Nama yang muncul lebih dari satu kali pada vendor demo dianggap ambigu: tidak dipetakan dan tidak diberi tier.

## Melihat isi database

`node database/query.mjs "SELECT * FROM categories"` (hanya SELECT).

## Reset database lokal

Ini keputusan manual dan menghapus semua data lokal. Hentikan server, buat salinan dulu kalau datanya masih diperlukan, hapus `event_supply.db`, `event_supply.db-shm`, dan `event_supply.db-wal` di `backend/database/`, lalu ulangi langkah 2 sampai 4.

## Akun demo

admin@example.com, vendor.verified@example.com, vendor.pending@example.com, mahasiswa@example.com (password ditentukan saat akun dibuat; nilainya tidak ditulis di dokumen ini).

## Fungsi repository

Semua repository katalog adalah factory dengan `db` yang disuntikkan (`createXRepository(db)`), hanya membaca, dan **tidak membuka transaksi sendiri**. Transaksi baca (`withReadSnapshot`) dikelola service, jadi method ini aman dipanggil di dalam maupun di luar snapshot. Nama kolom hasil query memakai alias camelCase sesuai `MARKETPLACE_API_CONTRACT.md` Section 8.

| Repository (berkas) | Method | Hasil |
|---|---|---|
| `createProductsRepository` (`repositories/products.mjs`) | `listPublic({ search, categoryId, vendorId, transactionType, mechanism, sort, limit, offset })` | `{ rows: ProductRow[], totalItems }` |
| | `findPublicById(productId)` | `ProductRow` atau `null` |
| | `listPriceTiers(productId)` | `TierRow[]` (kosong untuk RFQ dan produk tersembunyi) |
| | `findMatchingPriceTiers(productId, qty)` | `TierRow[]` (0, 1, atau 2 baris; service memutuskan konflik) |
| `createCategoriesRepository` (`repositories/categories.mjs`) | `listPublic()` | `CategoryRow[]` urut nama (tanpa beda huruf), lalu ID |
| `createVendorsRepository` (`repositories/vendors.mjs`) | `findPublicById(vendorId)` | `VendorRow` atau `null` |

Aturan penting:

- Semua jalur produk memakai predikat visibilitas yang sama: produk aktif, vendor `VERIFIED`, pemilik akun `ACTIVE` berperan `VENDOR`, dan `transaction_type IS NOT NULL`. Produk lama bertipe NULL tidak tampil sampai direkonsiliasi. Produk tersembunyi tampil sama seperti produk yang tidak ada (`null` atau array kosong).
- `listPublic` menghitung total dan mengambil halaman dalam **satu statement SQL**, jadi keduanya pasti dari snapshot yang sama tanpa transaksi bersarang. Halaman di luar jangkauan mengembalikan `rows: []` dengan `totalItems` tetap.
- Urutan: `newest` = `updated_at` terbaru lalu `product_id` turun; `price_asc` / `price_desc` memakai `harga_mulai`, harga NULL selalu terakhir, tie-break `product_id` naik.
- Pencarian memakai `LIKE ... ESCAPE`, sehingga `%`, `_`, dan `\` bersifat literal. Pencocokan tanpa beda huruf hanya untuk ASCII.
- Tier: rentang inklusif di kedua ujung, `max_qty` NULL berarti tanpa batas, seluruh kuantitas memakai satu harga (bukan progresif).
- Input ID/qty tidak valid mengembalikan `null` atau `[]`; opsi `listPublic` yang tidak valid melempar `TypeError`.

`getProducts()` dan `getTierPrice()` yang lama (memakai koneksi global) sudah dihapus. Tidak ada pemanggil lain di `develop` (dicek dengan `git grep`).
