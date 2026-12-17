# Event Supply — Marketplace API Contract v1.0

> For Package 3 schema v3 rules, inventory, confirmation and activation, see the [final backend integration contract](FINAL_BACKEND_INTEGRATION_CONTRACT.md).

**16 December 2026 · Module 03A · Owner: Arqam (Backend & Integration)**

Status: working implementation baseline for team handoff. REST endpoints below are **not yet implemented**. Examples are fictitious fixtures, not live database records. Source baseline: `develop` / `36ec71f` (PR #10 authentication and PR #11 database schema v1, 302/302 local regression tests reported). Existing `products.mjs` exports `getProducts()` and `getTierPrice(productId, qty)`; Dafa owns their DI-based replacement in database PR 2. This document formalizes the earlier Marketplace draft and supersedes its unspecified details. No additional tables, new dependencies, or authentication redesign required.

## 1. Scope and responsibilities

Public read-only catalogue, categories, product details, quantity tiers, price estimates, and public vendor profile. Guests and all authenticated roles may browse. Procurement, checkout, inventory reservation, quotation submission/acceptance, vendor product writes, and admin writes are separate modules. No payment integration. The estimates here do not reserve stock or guarantee availability. Dafa PR 3 owns rental availability and atomic inventory operations.

| Owner | Responsibility |
|---|---|
| Arqam | HTTP contract, request validation, public DTO mapper, pricing service, controller/router/runtime, integration tests |
| Dafa | Schema v1, seed fixtures, repositories and SQLite queries/tests, PR 2; inventory/availability in PR 3 |
| Caca | Shared API client, marketplace-specific wrappers, catalogue/detail/estimate UI, frontend tests |
| Sophy | Vendor product management forms and Admin product monitoring aligned with this read contract; private write contracts later |
| Steaven | Business validation and UAT |

## 2. HTTP conventions

Local API base URL: `http://127.0.0.1:3000/api`; frontend origin `http://localhost:5173`. All routes below use GET, no request body and no Bearer token required. An expired or missing token must not prevent browsing. Frontend uses the existing shared API client; authentication behavior for protected endpoints remains unchanged. Do not add a separate client or AuthProvider.

| Method | Path relative to base | Data shape |
|---|---|---|
| GET | `/categories` | Category[] |
| GET | `/products` | `{items: ProductSummary[], pagination: Pagination}` |
| GET | `/products/:id` | ProductDetail |
| GET | `/products/:id/price-tiers` | PriceTier[] |
| GET | `/products/:id/price-estimate?qty=75` | PriceEstimate |
| GET | `/vendors/:id` | PublicVendor |

Use existing `sendSuccess` with HTTP 200 and `{success:true,message,data}`. Validation uses `sendValidationError` HTTP 400; business errors use `AppError` and existing error middleware. No new response envelope. Frontend branches on HTTP status and error code, not success message text. All JSON keys use camelCase. ID, quantity, and rupiah values are JSON safe integers; no floating-point money, formatted currency strings, or numeric strings in responses. Nullable fields explicitly return `null`. Collections return arrays (including `[]`). No credential, hash, private evidence or raw DB row in responses. Explicit DTO allowlist is mandatory; existing hash stripping is only defense-in-depth. Public catalogue responses use `Cache-Control: no-store` for MVP so changes in visibility/pricing are not deliberately cached.

Success messages (fixed for consistency): Categories retrieved successfully; Products retrieved successfully; Product retrieved successfully; Price tiers retrieved successfully; Price estimated successfully; Vendor retrieved successfully (respectively).

## 3. Public visibility

All product paths, including detail, tiers and estimate, enforce the same predicate:

```sql
FROM products p
JOIN vendors v ON v.vendor_id = p.vendor_id
JOIN users u ON u.user_id = v.user_id
JOIN categories c ON c.category_id = p.category_id
WHERE p.is_active = 1
  AND v.status_verifikasi = 'VERIFIED'
  AND u.status_akun = 'ACTIVE'
  AND u.role = 'VENDOR'
  AND p.transaction_type IS NOT NULL
```

Only known transaction types are allowed. No fallback from `jenis = GOODS` to PURCHASE. Legacy NULL types are excluded until controlled reconciliation. Zero stock is still visible; catalogue eligibility is not purchase availability. Missing and hidden products return the same 404 response. Public vendor endpoint requires verified vendor, active owner and VENDOR role, but does not require an active listing. Categories are public master data, including categories with no eligible products. Do not expose user ID, owner email/phone, `bukti_supplier`, `verified_by`, hashes, audit logs, or private store data. For this MVP public vendor profile includes only store name, store address (if explicitly supplied as public business address), description and verification status. No extra contact fields.

## 4. Product list — GET /products

| Query key | Type/default | Validation / behavior |
|---|---|---|
| `search` | optional string | trim; 1–100 Unicode code points when supplied; whitespace-only invalid; literal substring of name, specification or vendor name, ASCII case-insensitive matching; SQL wildcard characters treated literally |
| `categoryId` | optional positive integer | safe integer, strict decimal |
| `vendorId` | optional positive integer | safe integer, strict decimal |
| `transactionType` | optional enum | PURCHASE, RENTAL, SERVICE |
| `mechanism` | optional enum | TIERED, RFQ |
| `sort` | enum, default `newest` | newest, price_asc, price_desc |
| `page` | positive integer, default 1 | 1–10000 |
| `limit` | positive integer, default 20 | 1–100 |

Filters combine with AND. Search conditions combine with OR within parentheses. No unknown/duplicate parameters, arrays, nested query objects, control characters, signed/exponential/decimal numeric notation, zero or unsafe integers. Missing optional values are omitted; empty provided values are invalid. `newest` means most recently updated (`updated_at DESC, product_id DESC`), because current schema has no product creation timestamp. Price sort uses `harga_mulai` (indicative per-unit/per-day values, not comparable total transaction costs); NULL prices last in both directions, deterministic tie-break `product_id ASC`. Use bound parameters and a fixed sort allowlist; escape LIKE `%`, `_`, and escape character. `totalItems` counts eligible filtered products before pagination; `totalPages = ceil(totalItems / limit)`, zero when no matches. An out-of-range but valid page returns empty `items` with unchanged metadata. Data/count must use identical predicates and a consistent read snapshot.

Example request: `GET /api/products?search=seminar&transactionType=PURCHASE&page=1&limit=20`

```json
{
  "success": true,
  "message": "Products retrieved successfully",
  "data": {
    "items": [
      {
        "id": 1,
        "name": "Seminar Kit Basic",
        "category": {"id": 1, "name": "Merchandise"},
        "vendor": {"id": 2, "name": "Event Merchandise", "verificationStatus": "VERIFIED"},
        "transactionType": "PURCHASE",
        "mechanism": "TIERED",
        "unit": "pcs",
        "minOrder": 10,
        "startingPrice": 25000,
        "stock": 500,
        "rentalPriceUnit": null
      }
    ],
    "pagination": {"page": 1, "limit": 20, "totalItems": 1, "totalPages": 1}
  }
}
```

## 5. Product details and reference data

`GET /products/:id` returns ProductSummary plus nullable `description` and `priceTiers`. `GET /products/:id/price-tiers` returns the same `priceTiers` array directly in `data`. Sort tiers by `minQty ASC`, `tier_id ASC`. RFQ returns an empty array, regardless of any stray legacy tier rows. TIERED with no configured tiers returns empty array; estimate then fails with 409. Do not substitute `startingPrice` for a missing tier. Detail example:

```json
{
  "success": true,
  "message": "Product retrieved successfully",
  "data": {
    "id": 1,
    "name": "Seminar Kit Basic",
    "description": "Notebook, tote bag, dan alat tulis",
    "category": {"id": 1, "name": "Merchandise"},
    "vendor": {"id": 2, "name": "Event Merchandise", "verificationStatus": "VERIFIED"},
    "transactionType": "PURCHASE",
    "mechanism": "TIERED",
    "unit": "pcs",
    "minOrder": 10,
    "startingPrice": 25000,
    "stock": 500,
    "rentalPriceUnit": null,
    "priceTiers": [
      {"minQty": 10, "maxQty": 49, "unitPrice": 25000},
      {"minQty": 50, "maxQty": 99, "unitPrice": 22000},
      {"minQty": 100, "maxQty": null, "unitPrice": 20000}
    ]
  }
}
```

Price tiers endpoint example:

```json
{"success":true,"message":"Price tiers retrieved successfully","data":[{"minQty":10,"maxQty":49,"unitPrice":25000},{"minQty":50,"maxQty":99,"unitPrice":22000},{"minQty":100,"maxQty":null,"unitPrice":20000}]}
```

`GET /categories`: no query parameters; ascending category name (NOCASE), then category ID; includes empty categories.

```json
{"success":true,"message":"Categories retrieved successfully","data":[{"id":1,"name":"Merchandise","description":null}]}
```

`GET /vendors/:id`: no query parameters; public business profile only.

```json
{"success":true,"message":"Vendor retrieved successfully","data":{"id":2,"name":"Event Merchandise","address":"Surabaya","description":"Perlengkapan event kampus","verificationStatus":"VERIFIED"}}
```

Path IDs are positive safe integers in strict decimal notation. Unknown query keys on categories, detail, tiers and vendor routes yield 400.

### Database mapping (schema v1)

| DB column | Public field | Notes |
|---|---|---|
| products.product_id | id | number |
| products.nama | name | string |
| products.spesifikasi | description | nullable, detail only |
| products.satuan | unit | string |
| products.mekanisme | mechanism | TIERED / RFQ |
| products.transaction_type | transactionType | PURCHASE / RENTAL / SERVICE |
| products.min_order | minOrder | positive integer |
| products.harga_mulai | startingPrice | nonnegative integer IDR or null; indicative |
| products.stok | stock | PURCHASE available physical stock; RENTAL total capacity; SERVICE null |
| products.rental_price_unit | rentalPriceUnit | DAY for RENTAL, otherwise null |
| categories.category_id, nama, deskripsi | category.id/name or Category.id/name/description | description nullable |
| vendors.vendor_id, nama_vendor, status_verifikasi | vendor.id/name/verificationStatus | VERIFIED only |
| vendors.alamat, deskripsi | address, description | nullable public vendor profile fields only |
| price_tiers.min_qty, max_qty, harga_satuan | minQty, maxQty, unitPrice | maxQty null means open-ended |

`jenis` stays internal (GOODS for PURCHASE/RENTAL, SERVICE for SERVICE). Type immutable once assigned under PR #11. No API field for product image or vendor ratings in this module; use UI placeholder rather than inventing schema fields. If future media/ratings support is added, revise the contract explicitly.

## 6. Price estimation — GET /products/:id/price-estimate

Query: `qty` required, integer 1..Number.MAX_SAFE_INTEGER; `rentalStartDate`, `rentalEndDate` both required for RENTAL, forbidden for PURCHASE/SERVICE. Strict date-only `YYYY-MM-DD`, actual Gregorian calendar date (year 0001–9999), end > start. Date difference uses calendar days, not timezone-dependent elapsed hours; business timezone WIB. Start must be today (WIB) or later; inject a clock for tests. `qty >= minOrder` applies to all types/mechanisms. Service scheduling is a separate procurement field, not accepted by this estimate endpoint.

Tier range inclusive at both ends; NULL maximum means unbounded. Select exactly one matching tier using quantity alone; entire quantity gets that unit price, not progressive prices. No matching tier => 409 PRICE_TIER_NOT_FOUND. Multiple matching tiers => 409 PRICE_TIER_CONFLICT; never silently choose first match. Validate numeric row values before calculations; unsafe integer subtotal => 400 VALIDATION_ERROR (qty field, safe range). Corrupt unexpected data => generic 500, no DB details. No pricing writes.

| Type | TIERED subtotal | rentalDays |
|---|---|---|
| PURCHASE | qty × unitPrice | null |
| RENTAL | qty × daily unitPrice × rentalDays | positive integer |
| SERVICE | qty × unitPrice | null |

Rental interval is half-open [start, end), so 20–23 December = 3 days. For RFQ, after validating quantity and rental dates where applicable, return HTTP 200 with `unitPrice: null`, `subtotal: null`, `requiresQuotation: true`, and applicable `rentalDays`. RFQ starting price remains only a catalogue hint. `isEstimate: true` in every successful response. Stock/capacity checks, reservations, final quotation and total recalculation are deferred to transaction modules; even quantity greater than listed stock can receive a price estimate. Frontend may show a stock/capacity warning, not a guarantee.

PURCHASE example: `GET /api/products/1/price-estimate?qty=75`

```json
{"success":true,"message":"Price estimated successfully","data":{"productId":1,"transactionType":"PURCHASE","mechanism":"TIERED","quantity":75,"unitPrice":22000,"subtotal":1650000,"rentalDays":null,"isEstimate":true,"requiresQuotation":false}}
```

RENTAL example: `GET /api/products/2/price-estimate?qty=3&rentalStartDate=2026-12-20&rentalEndDate=2026-12-23` (illustrative date relative to document date; use future dates in live tests).

```json
{"success":true,"message":"Price estimated successfully","data":{"productId":2,"transactionType":"RENTAL","mechanism":"TIERED","quantity":3,"unitPrice":100000,"subtotal":900000,"rentalDays":3,"isEstimate":true,"requiresQuotation":false}}
```

SERVICE RFQ example: `GET /api/products/3/price-estimate?qty=2`

```json
{"success":true,"message":"Price estimated successfully","data":{"productId":3,"transactionType":"SERVICE","mechanism":"RFQ","quantity":2,"unitPrice":null,"subtotal":null,"rentalDays":null,"isEstimate":true,"requiresQuotation":true}}
```

## 7. Error contract

| HTTP | code | message / trigger |
|---|---|---|
| 400 | VALIDATION_ERROR | Validation failed; unsupported/invalid parameter, ID, qty below MOQ, bad rental date, overflow |
| 404 | PRODUCT_NOT_FOUND | Product not found (missing or hidden; all product routes) |
| 404 | VENDOR_NOT_FOUND | Vendor not found (missing or not publicly eligible) |
| 409 | PRICE_TIER_NOT_FOUND | No price tier matches the requested quantity |
| 409 | PRICE_TIER_CONFLICT | Product price tiers are inconsistent |
| 500 | INTERNAL_SERVER_ERROR | Internal server error; unexpected failure |

```json
{"success":false,"message":"Validation failed","code":"VALIDATION_ERROR","errors":[{"field":"qty","message":"Quantity must be a positive integer"}]}
```

```json
{"success":false,"message":"Product not found","code":"PRODUCT_NOT_FOUND"}
```

Validation errors use `errors` as an array of `{field,message}`. Generic business errors do not have `errors`. Field names are public query keys, `id`, or `query` (unsupported keys); never echo arbitrary user input or SQL. Validate syntax/shape first; valid IDs for missing/hidden entities produce 404; perform product-specific semantic validation after visibility check; no leaking hidden entity details. Existing global middleware handles unmatched routes/invalid JSON unchanged. No auth 401/403 requirement for public reads.

## 8. Repository interface for Dafa (PR 2)

Implement synchronous factory functions with injected SQLite `db`, no import of the global live database in the new factories. Query-only methods; controller/service own HTTP and pricing calculation. Coordinate any change to this interface before coding. No raw SQL in service, no HTTP response objects in repository. Preserve legacy exports only if an actual caller requires them (check references); no duplicate business pricing implementations.

```js
const products = createProductsRepository(db);
const categories = createCategoriesRepository(db);
const vendors = createVendorsRepository(db);

// products
products.listPublic({ search, categoryId, vendorId, transactionType, mechanism,
  sort, limit, offset }); // => { rows: ProductRow[], totalItems: number }
products.findPublicById(productId); // => ProductRow | null
products.listPriceTiers(productId); // => TierRow[] (public eligible product, TIERED only)
products.findMatchingPriceTiers(productId, qty); // => TierRow[] (0, 1, or 2+; LIMIT 2 sufficient)
// categories
categories.listPublic(); // => CategoryRow[]
// vendors
vendors.findPublicById(vendorId); // => VendorRow | null
```

Return normalized SQL column aliases below, NOT the nested HTTP response or wrapper. Use explicit SELECT columns (no SELECT *). Service owns DTO nesting and safe-value checks. Missing row is null (not undefined). The caller first resolves a public product for tier reads; tier methods also enforce public visibility and TIERED, so no hidden data escape through future callers. Keep detail/tiers/estimate related reads consistent in a synchronous read snapshot (no await inside SQLite transaction; no nesting). For list count and page use a shared predicate and one read snapshot. Do not add write transactions or reserve anything here.

```ts
// Interface documentation only; project remains JavaScript ESM .mjs.
type ProductRow = {
  id: number; name: string; description: string | null;
  categoryId: number; categoryName: string;
  vendorId: number; vendorName: string; verificationStatus: 'VERIFIED';
  transactionType: 'PURCHASE' | 'RENTAL' | 'SERVICE';
  mechanism: 'TIERED' | 'RFQ'; unit: string; minOrder: number;
  startingPrice: number | null; stock: number | null;
  rentalPriceUnit: 'DAY' | null;
};
type TierRow = { minQty: number; maxQty: number | null; unitPrice: number };
type CategoryRow = { id: number; name: string; description: string | null };
type VendorRow = { id: number; name: string; address: string | null;
  description: string | null; verificationStatus: 'VERIFIED' };
```

Dafa: use parameterized SQL for all variable input; fixed ORDER BY fragments selected from enum. Include tests for all visibility combinations, search escaping, combined filters, stable pagination/count, null-price sorting, empty rows, RFQ/hidden tiers, matching tier boundaries and overlapping legacy tiers. Fresh v1 and migrated v1 must behave consistently. No live DB files, credentials, backups, or .env in Git.

## 9. Arqam implementation layout

- `backend/utils/marketplace-validation.mjs`: pure validators `{data, errors}`, explicit own properties and allowlists; validate request query/path, then product-specific estimate semantics via service validator.
- `backend/utils/product-mapper.mjs`: explicit DTO projections; reject invalid internal row types rather than coerce unsafe values.
- `backend/services/marketplace.service.mjs`: `createMarketplaceService({products,categories,vendors,...})`; pricing and business rules, AppError for public failures, no global DB import. Use a typed validation result for product-dependent input errors so controller can call `sendValidationError` (AppError alone does not carry errors array). Keep SQL snapshot dependency coordinated with Dafa.
- `backend/controllers/marketplace.controller.mjs`: factory, validate, invoke service, `sendSuccess` / `sendValidationError`; existing Express async error handling.
- `backend/routes/marketplace.routes.mjs`: factory; GET routes `/categories`, `/products`, `/products/:id`, `/products/:id/price-tiers`, `/products/:id/price-estimate`, `/vendors/:id`; public no auth middleware; no-store.
- `backend/runtime/marketplace-runtime.mjs`: wire factories when Dafa repositories are ready; require initialized v1 DB rather than silently guessing legacy fields.
- `backend/app.mjs`: add optional `marketplaceRouter`, mount under `/api` before `notFoundHandler`/`errorHandler`; preserve auth mount, CORS, root and health.
- `backend/server.mjs`: compose marketplace runtime alongside auth in a later checkpoint; no automatic destructive migration or seed.
- Tests: `marketplace-validation.test.mjs`, `marketplace-service.test.mjs`, `marketplace-http-integration.test.mjs`, mapper tests as needed. Use stub repositories initially, actual memory SQLite after PR 2. Retain all 302 baseline tests.

## 10. Frontend integration notes

Caca: mock data uses precisely the DTO shapes above, separate from UI, clearly DEMO. Switch to actual HTTP after backend merged. Debounce search/qty, cancel or disregard stale responses; reset page when filters change; no local final tier computation. Display Rp formatted values; distinguish null from zero. For RFQ, display Minta Penawaran, no invented final price. Rental label /unit/hari and date selectors; stock is total rental capacity, not free units for selected dates. Use loading/empty/error states, no automatic redirect to Login for public requests. Protected transaction UX remains auth-based. Do not assume service scheduling, media upload, availability API or vendor write endpoints exist yet.

Sophy: reuse transactionType/mechanism values, pricing terminology, conditional stock and rental unit fields from BRD; future admin/vendor API contracts are separate. Do not reuse public GETs as a substitute for own-vendor private list or unverified products. Listing type cannot change after assigned; use new listing and deactivate old as appropriate.

## 11. Acceptance and merge gate

| ID | Scenario | Expected |
|---|---|---|
| M01 | Guest GET categories/products/details | 200; correct envelopes, no token required |
| M02 | Vendor unverified/suspended, owner suspended/wrong role, product inactive or legacy NULL | Excluded; all direct product reads 404 |
| M03 | Public vendor profile absent/not eligible | 404, no private fields |
| M04 | Combined search/filters including SQL metacharacters | Literal matching, no injection, correct count |
| M05 | Pagination ties, empty/out-of-range page, NULL prices | Stable sort; accurate pagination, [] |
| M06 | Unknown/repeated/nested keys, unsafe or decimal ID/qty/page | 400 VALIDATION_ERROR |
| M07 | Tier lower/upper boundary and open upper | Exactly one tier, correct whole-qty price |
| M08 | Qty below MOQ or missing | 400 with field qty |
| M09 | Missing matching tier or overlapping tiers | 409 distinct codes, no arbitrary price |
| M10 | RENTAL 1 day / 3 days, TIERED and RFQ | Correct days, subtotal or null; no reservation |
| M11 | Invalid calendar date, past start, equal/reversed dates, rental fields for other type | 400 |
| M12 | SERVICE TIERED / RFQ, zero price | Correct subtotal or null, stock null |
| M13 | RFQ with stray legacy tiers | Empty tiers; no final price, requiresQuotation true |
| M14 | Safe integer multiplication overflow | 400; no rounded subtotal |
| M15 | Repository throws / unexpected invalid internal data | Generic 500; no secrets/raw error |
| M16 | Full auth regression and SQLite integration | Existing 302 tests retained; new tests pass |

Final integration only after Dafa PR 2 reviewed, merged, and full regression + Postman checks passed. Test fresh and migrated schemas in isolated DBs; do not seed/migrate the primary local DB until operational procedure is approved. Review allowlisted staged files and outgoing commits before push. No `git add .`, force push, actual API key, credentials, tokens, .env, database, backups, Postman local artifacts, or temporary harness files in Git. Keep security patterns and logs sanitized. Use feature/backend-foundation -> develop PR. No production-readiness claim.

## 12. Decisions introduced by this contract

Defaults and limits, newest-as-updated sorting, NULL ordering, literal search semantics, public DTO allowlist, error codes, no-store caching, date query names (`rentalStartDate`, `rentalEndDate`, replacing the earlier illustrative startDate/endDate), and normalized repository interface are newly selected implementation decisions. Verify with team before changing; do not silently redefine them. Schema v1 actual DB names for procurement/order dates are `rental_start_date` and `rental_end_date`, not the older proposed `_at` names. PR #11 source is merged; primary local database migration remains a separate operational task. No API functionality or repository PR 2 completion is implied by this document.
## Integration Amendment — 17 December 2026

### Public Vendor Address Privacy

GET /api/vendors/:id always returns address: null.
The field remains in PublicVendor for DTO compatibility.
Stored vendor addresses remain available only through
authorized private management endpoints.

Frontend must not infer a missing vendor profile from
a null address or display a fabricated address.

Verified by CI01-B public DTO and HTTP regression tests.
