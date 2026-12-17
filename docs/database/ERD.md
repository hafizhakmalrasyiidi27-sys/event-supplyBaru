# ERD Database Event Supply (skema versi 1)

Dibuat dari `backend/database/schema.sql` yang aktual, 14 tabel. Diagram memakai Mermaid (tampil otomatis di GitHub). Kolom penting saja; daftar lengkap ada di [kamus data](DATA_DICTIONARY.md).

```mermaid
erDiagram
    users |o--o{ vendors : "verified_by"
    users ||--|o vendors : "user_id"
    categories ||--o{ products : "category_id"
    vendors ||--o{ products : "vendor_id"
    products ||--o{ price_tiers : "product_id"
    users ||--o{ sessions : "user_id"
    users |o--o{ activity_logs : "target_user_id"
    users |o--o{ activity_logs : "actor_id"
    users ||--o{ procurement_lists : "user_id"
    products ||--o{ procurement_items : "product_id"
    procurement_lists ||--o{ procurement_items : "list_id"
    vendors ||--o{ orders : "vendor_id"
    procurement_lists ||--o{ orders : "list_id"
    products ||--o{ order_items : "product_id"
    orders ||--o{ order_items : "order_id"
    order_items ||--o{ quotations : "order_item_id"
    users ||--o{ order_status_histories : "changed_by"
    orders ||--o{ order_status_histories : "order_id"
    orders ||--|o reviews : "order_id"
    users {
        INTEGER user_id PK
        TEXT email UK
        TEXT role
        TEXT status_akun
    }
    categories {
        INTEGER category_id PK
        TEXT nama UK
    }
    vendors {
        INTEGER vendor_id PK
        INTEGER user_id FK
        TEXT status_verifikasi
    }
    products {
        INTEGER product_id PK
        INTEGER vendor_id FK
        INTEGER category_id FK
        TEXT jenis
        TEXT mekanisme
        TEXT transaction_type
        TEXT rental_price_unit
        INTEGER stok
    }
    price_tiers {
        INTEGER tier_id PK
        INTEGER product_id FK
        INTEGER min_qty
        INTEGER harga_satuan
    }
    sessions {
        INTEGER session_id PK
        INTEGER user_id FK
        TEXT token_hash UK
        TEXT expires_at
    }
    activity_logs {
        INTEGER log_id PK
        INTEGER actor_id FK
        TEXT action
        TEXT result
    }
    procurement_lists {
        INTEGER list_id PK
        INTEGER user_id FK
        TEXT status
    }
    procurement_items {
        INTEGER item_id PK
        INTEGER list_id FK
        INTEGER product_id FK
        INTEGER qty
        TEXT rental_start_date
        TEXT rental_end_date
        TEXT service_scheduled_at
    }
    orders {
        INTEGER order_id PK
        INTEGER list_id FK
        INTEGER vendor_id FK
        TEXT kode_order UK
        TEXT status
        TEXT deleted_at
    }
    order_items {
        INTEGER order_item_id PK
        INTEGER order_id FK
        INTEGER product_id FK
        INTEGER qty
        TEXT transaction_type_snapshot
        INTEGER rental_days
        TEXT stock_state
    }
    quotations {
        INTEGER quotation_id PK
        INTEGER order_item_id FK
        TEXT status
    }
    order_status_histories {
        INTEGER history_id PK
        INTEGER order_id FK
        INTEGER changed_by FK
        TEXT status_baru
    }
    reviews {
        INTEGER review_id PK
        INTEGER order_id FK,UK
        INTEGER rating
    }
```

## Cara membaca

- `||--o{` artinya satu ke banyak, `||--|o` artinya satu ke nol atau satu.
- Satu daftar pengadaan menghasilkan satu order per vendor (`orders` unik pada `list_id` + `vendor_id`).
- `order_items` menyimpan snapshot tipe, harga, dan data sewa atau jadwal, sehingga perubahan produk kemudian tidak mengubah order lama.
- Aturan stok, kapasitas sewa, dan CHECK/trigger dijelaskan di kamus data dan README database.
