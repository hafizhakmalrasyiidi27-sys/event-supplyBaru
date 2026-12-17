# Final backend integration contract — Package 3

All paths are relative to /api. Existing Bearer authentication, role and ownership checks, pagination, no-store, envelope, and DTO contracts apply.

| Area | Explicit EVENT_SUPPLY_APPROVALS entries |
| --- | --- |
| Marketplace | marketplace |
| Student procurement, checkout | procurement, marketplace |
| Order workflow, RFQ, reviews | orderWorkflow, reviews; procurement for student routes |
| Vendor/admin product management | productPersistence on v3; marketplace for public visibility indicators |
| Publication and moderation | productPublication and productModeration individually; productPersistence also required |
| Inventory and confirmation | inventory on v3; orderWorkflow and orderConfirmation for confirmation. Product edits also require productPersistence. |
| Dashboard | orderReporting, completionHistory for financials. Vendor RFQ workload additionally uses orderWorkflow. |
| AV39 | vendorVerification and verified v2/v3 safeguards, with server-only AV39_ETAG_KEY and AV39_ETAG_EPOCH |

## Vendor confirmation

`PATCH /api/vendor/orders/:orderId/status` with `{"status":"CONFIRMED"}` requires an ACTIVE vendor who owns the PENDING order and a VERIFIED store. Success uses the existing order detail and status history:

```json
{"success":true,"message":"Order status updated successfully","data":{"id":4,"listId":2,"vendorId":3,"code":"EXAMPLE","status":"CONFIRMED","totalIdr":100,"pricingComplete":true,"neededDate":null,"createdAt":"2026-12-18T07:00:00Z","items":[{"id":7,"productId":9,"productName":"Example","unit":"unit","mechanism":"TIERED","transactionType":"PURCHASE","qty":1,"customSpecification":null,"unitPrice":100,"subtotal":100,"rentalStartDate":null,"rentalEndDate":null,"rentalDays":null,"rentalPriceUnit":null,"serviceScheduledAt":null,"stockState":"DEDUCTED"}],"history":[{"id":10,"status":"PENDING","changedAt":"2026-12-18T07:00:00Z"},{"id":11,"status":"CONFIRMED","changedAt":"2026-12-18T08:00:00Z"}]}}
```

Confirmation checks final prices, current eligible products, aggregate PURCHASE stock, half-open rental availability, and SERVICE schedule. Rental start must be today in WIB or later. Binding reservations are CONFIRMED, PROCESSING, and COMPLETED, including soft-deleted orders. Purchase deduction, item states, confirmed_at, status, audit and history commit atomically. Checkout still does not deduct inventory. Fulfillment requires DEDUCTED purchase snapshots. Repeating confirmation, skipping states, confirming unresolved RFQ, and cancelling after confirmation are disallowed.

On 409, refresh state before retrying. `ORDER_STATE_CONFLICT` means an ineligible status or stock state or disabled confirmation; `ORDER_PRODUCT_UNAVAILABLE` means the product is no longer eligible; `ORDER_SCHEDULE_UNAVAILABLE` means its schedule has passed; `INSUFFICIENT_STOCK` and `RENTAL_CAPACITY_CONFLICT` mean insufficient current availability. `ORDER_TOTAL_OVERFLOW` indicates unsupported monetary arithmetic. Foreign/deleted orders give 404. Corrupt persisted data or required write failure yields a safe 500 response with rollback; SQLite writer contention can yield 503.

## Product and inventory controls

- `PATCH /api/vendor/products/:id/inventory` accepts `{"expectedStock":100,"stock":80}` for PURCHASE and a VERIFIED owner. Both integers must be nonnegative and safe. Success returns 200, message `Product stock updated successfully`, and the managed product detail. Stale returns 409 `PURCHASE_STOCK_STALE`; identical stock is a no-op. General edits do not write PURCHASE stock.
- RENTAL capacity remains `PATCH /api/vendor/products/:id` with `{"expectedCapacity":10,"stock":8}`. Stale gives `RENTAL_CAPACITY_STALE`; below booking peak gives `RENTAL_CAPACITY_CONFLICT`; unchanged capacity is a no-op.
- Moderation enums remain UNLOCKED, LOCKED, REVIEW_REQUIRED. Lock unpublishes; unlock does not republish. New vendor drafts are inactive and UNLOCKED. Seed fixtures are inactive and REVIEW_REQUIRED: explicitly review/repair, unlock and publish using eligible actors.
- Published TIERED prices require 1–50 contiguous tiers, exactly from MOQ, ending in an open tier; starting price must equal the minimum. Unpublish before editing an active TIERED tier set. Incomplete non-overlapping tiers are permitted on drafts. RFQ indicative price may be null and RFQ public tiers remain empty.
- Public v3 catalogue, tiers, estimates and dashboard visibility share the same active/UNLOCKED and eligibility predicate. Procurement and checkout use the catalogue repository. Vendor must be VERIFIED with ACTIVE VENDOR owner, product data and pricing must be valid, and category must exist. Zero stock alone does not hide a valid product.
- AV39 uses the existing strong ETag and If-Match behavior: 428 missing, 400 malformed/unsupported, 412 weak or stale. Refetch detail after mutation or 412. Existing RBAC, conflict precedence, exposed ETag/Retry-After, and private cache rules apply.

## Reporting and local startup

B05 retains WIB filter and completion-history semantics. Unfinished RFQ is excluded from completed GMV, which is not cash or settled revenue. Empty completed cohorts have zero count and GMV with null AOV. Unavailable capabilities retain null.

Implementation and gates are in the server; production activation, data migration and frontend integration are separate. For an approved disposable local run, from backend in PowerShell:

```powershell
$env:EVENT_SUPPLY_DB_PATH = Join-Path ([IO.Path]::GetTempPath()) ("event-supply-demo-" + [guid]::NewGuid() + ".db")
node database/init.mjs
node database/seed.mjs
$env:EVENT_SUPPLY_APPROVALS = 'marketplace,procurement,orderWorkflow,reviews,orderReporting,completionHistory,productPersistence,productPublication,productModeration,inventory,orderConfirmation'
npm.cmd start
```

The server does not migrate or seed automatically. Explicit database paths bypass loading local dotenv. AV39 requires separate approval and securely provisioned key and stable epoch. Payment, refunds, stock restoration, post-confirmation cancellation, A08 and suspended-store fulfillment exceptions remain deferred.
