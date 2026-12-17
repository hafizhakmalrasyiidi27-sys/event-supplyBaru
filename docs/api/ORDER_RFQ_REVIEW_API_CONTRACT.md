# Event Supply — Orders, RFQ, and Reviews API

> For Package 3 schema v3 rules, inventory, confirmation and activation, see the [final backend integration contract](FINAL_BACKEND_INTEGRATION_CONTRACT.md).

Package 2 adapter contract. Paths below are relative to `/api`. Protected routes require the existing Bearer authentication and recheck the active account, current role and resource scope using CP04. Private endpoint responses use `Cache-Control: no-store` in the prepared app.

## Endpoints

| Role | Method and path | Request and result |
| --- | --- | --- |
| STUDENT | GET /orders | Own order page. 200. |
| STUDENT | GET /orders/:orderId | Own order detail. 200. |
| VENDOR | GET /vendor/orders | Own store order page. 200. |
| VENDOR | GET /vendor/orders/:orderId | Own store order detail. 200. |
| ADMIN | GET /admin/orders | Platform order page. 200. |
| ADMIN | GET /admin/orders/:orderId | Platform order detail. 200. Admin has no order mutation. |
| STUDENT | PATCH /orders/:orderId/status | `{"status":"CANCELLED"}`. Returns updated detail, 200. |
| VENDOR | PATCH /vendor/orders/:orderId/status | `{"status":"REJECTED"}`, `PROCESSING`, or `COMPLETED` according to source status. Returns updated detail, 200. |
| STUDENT | GET /orders/:orderId/quotations | Own order quotation array, 200. |
| VENDOR | GET /vendor/orders/:orderId/quotations | Own store order quotation array, 200. |
| VENDOR | POST /vendor/orders/:orderId/quotations | `{"orderItemId":7,"unitPrice":50000,"expiresAt":"2026-12-22T00:00:00Z"}`. Returns offer, 201. |
| STUDENT | POST /orders/:orderId/quotations/accept | `{"quotationId":5}`. Returns updated order detail, 200. |
| STUDENT | POST /orders/:orderId/quotations/reject | `{"quotationId":5}`. Returns rejected quotation, 200. |
| STUDENT | POST /orders/:orderId/review | `{"rating":5,"comment":"Good condition"}`. Returns saved review, 201. |
| STUDENT | GET /orders/:orderId/review | Own review. Returns review, 200, or 404 when absent. |
| VENDOR | GET /vendor/reviews | Own store review page and rating aggregates, 200. |

Order and review lists default to page 1 and limit 20 (max page 10000 and limit 100). The only supported keys are `page` and `limit` with positive decimal integers. Order pages sort by descending order ID, review pages by descending review ID. Quote arrays are unpaginated and sort by descending quotation ID. Histories sort by ascending history ID. All non-list routes above reject query keys. Empty pages return `items:[]` with the requested pagination and unchanged filtered count. Orders with `deleted_at` are excluded from all scopes and related lookups. Read-only store access continues for active vendor users if store verification changes.

## JSON

Success responses use `{"success":true,"message":"...","data":...}`. The endpoint messages and examples below follow the implemented envelope.

**Order listing** (all roles)

    {"success":true,"message":"Orders retrieved successfully","data":{"items":[{"id":4,"listId":2,"vendorId":3,"code":"ORDER-EXAMPLE","status":"WAITING_QUOTE","totalIdr":null,"pricingComplete":false,"neededDate":null,"createdAt":"2026-12-18T07:00:00.000Z"}],"pagination":{"page":1,"limit":20,"totalItems":1,"totalPages":1}}}

**Order detail** (item and history examples included)

    {"success":true,"message":"Order retrieved successfully","data":{"id":4,"listId":2,"vendorId":3,"code":"ORDER-EXAMPLE","status":"WAITING_QUOTE","totalIdr":null,"pricingComplete":false,"neededDate":null,"createdAt":"2026-12-18T07:00:00.000Z","items":[{"id":7,"productId":9,"productName":"Projector","unit":"unit","mechanism":"RFQ","transactionType":"RENTAL","qty":1,"customSpecification":null,"unitPrice":null,"subtotal":null,"rentalStartDate":"2026-12-20","rentalEndDate":"2026-12-22","rentalDays":2,"rentalPriceUnit":"DAY","serviceScheduledAt":null,"stockState":null}],"history":[{"id":10,"status":"WAITING_QUOTE","changedAt":"2026-12-18T07:00:00.000Z"}]}}

**Quotation listing and creation**

    {"success":true,"message":"Quotations retrieved successfully","data":[{"id":5,"orderItemId":7,"unitPrice":50000,"expiresAt":"2026-12-22T00:00:00Z","status":"OFFERED","createdAt":"2026-12-18T08:00:00.000Z"}]}
    {"success":true,"message":"Quotation offered successfully","data":{"id":5,"orderItemId":7,"unitPrice":50000,"expiresAt":"2026-12-22T00:00:00Z","status":"OFFERED","createdAt":"2026-12-18T08:00:00.000Z"}}

**Acceptance** (single required RFQ item in this example)

    {"success":true,"message":"Quotation accepted successfully","data":{"id":4,"listId":2,"vendorId":3,"code":"ORDER-EXAMPLE","status":"PENDING","totalIdr":100000,"pricingComplete":true,"neededDate":null,"createdAt":"2026-12-18T07:00:00.000Z","items":[{"id":7,"productId":9,"productName":"Projector","unit":"unit","mechanism":"RFQ","transactionType":"RENTAL","qty":1,"customSpecification":null,"unitPrice":50000,"subtotal":100000,"rentalStartDate":"2026-12-20","rentalEndDate":"2026-12-22","rentalDays":2,"rentalPriceUnit":"DAY","serviceScheduledAt":null,"stockState":null}],"history":[{"id":10,"status":"WAITING_QUOTE","changedAt":"2026-12-18T07:00:00.000Z"},{"id":11,"status":"PENDING","changedAt":"2026-12-18T09:00:00.000Z"}]}}

**Rejection**

    {"success":true,"message":"Quotation rejected successfully","data":{"id":5,"orderItemId":7,"unitPrice":50000,"expiresAt":"2026-12-22T00:00:00Z","status":"REJECTED","createdAt":"2026-12-18T08:00:00.000Z"}}

**Reviews**

    {"success":true,"message":"Review submitted successfully","data":{"id":12,"orderId":4,"rating":5,"comment":"Good condition","createdAt":"2026-12-23T01:00:00.000Z"}}
    {"success":true,"message":"Review retrieved successfully","data":{"id":12,"orderId":4,"rating":5,"comment":"Good condition","createdAt":"2026-12-23T01:00:00.000Z"}}
    {"success":true,"message":"Reviews retrieved successfully","data":{"reviewCount":1,"averageRating":5,"items":[{"id":12,"orderId":4,"rating":5,"comment":"Good condition","createdAt":"2026-12-23T01:00:00.000Z"}],"pagination":{"page":1,"limit":20,"totalItems":1,"totalPages":1}}}

IDs, quantities and page values are positive safe integers. Money fields are nonnegative safe integer IDR; order total and item price/subtotal can be null. `pricingComplete` is boolean. Order code, product name and unit are strings. Date-only values are Gregorian `YYYY-MM-DD`, years 0001–9999. Timestamp strings use UTC. `neededDate`, item specification, rental dates/days/unit, service scheduling and stock state can be null when inapplicable. Stock states are `NOT_APPLIED`, `DEDUCTED` and `RESTORED`. Item transaction types are `PURCHASE`, `RENTAL`, `SERVICE` or null in legacy read snapshots. Reviews allow rating 1–5 and an optional nullable comment up to 1000 Unicode code points without control characters. Whitespace-only comments become null. No review editing or deletion. Review aggregates cover the store across all visible completed orders, independent of page; average is null and count zero for an empty set.

## State rules and finances

| Source | Target | Authorization |
| --- | --- | --- |
| WAITING_QUOTE | PENDING | All required RFQ quotations accepted by student owner |
| WAITING_QUOTE or PENDING | CANCELLED | Student owner |
| PENDING | REJECTED | Active vendor owner, VERIFIED store |
| CONFIRMED | PROCESSING | Active vendor owner, VERIFIED store |
| PROCESSING | COMPLETED | Active vendor owner, VERIFIED store |
| PENDING | CONFIRMED | Gated until DB-02 integration |

Order statuses are WAITING_QUOTE, PENDING, CONFIRMED, PROCESSING, COMPLETED, REJECTED and CANCELLED. Quote status values are OFFERED, ACCEPTED, REJECTED, EXPIRED and SUPERSEDED. New offers supersede outstanding offers for an unpriced item. Expired OFFERED quotes can remain recorded as OFFERED; evaluate `expiresAt` before exposing accept/reject. Rejection leaves the order WAITING_QUOTE and permits a replacement. Vendor offers and student acceptance require an active vendor owner with VENDOR role and VERIFIED store. Review creation requires an owned completed order; retries return a duplicate conflict. Suspended accounts cannot operate. Fulfillment for suspended stores and cancellation after confirmation are unavailable.

RFQ indicative catalogue price is not a final order price. Partial acceptance persists the accepted line while the order total is null. Zero is a valid priced total. PURCHASE/SERVICE subtotal is quantity × unit price. RENTAL additionally multiplies by days in the half-open date interval. Snapshot fields and TIERED prices are retained; accepted RFQ prices cannot be replaced. Acceptance does not confirm the order or change stock.

Dashboard keeps the existing WIB filters, status counts and DTOs. Completed GMV counts completed prices within the completion-history period, not cash or revenue. Unfinished RFQ is excluded. Empty completed data produces count and GMV zero with AOV null; unavailable metrics stay null. Vendor RFQ requiring action counts WAITING_QUOTE orders in the intake period with at least one unpriced RFQ line lacking a current unexpired offer. A vendor should refresh after submitting an offer or after a rejection. Product moderation/public visibility remain gated.

## Errors

    {"success":false,"message":"Validation failed","code":"VALIDATION_ERROR","errors":[{"field":"body","message":"Invalid or unsupported value"}]}

Business errors omit `errors`:

    {"success":false,"message":"Order or quotation state has changed or is ineligible","code":"ORDER_STATE_CONFLICT"}

| HTTP | Codes and adapter handling |
| --- | --- |
| 400 | `VALIDATION_ERROR` or `INVALID_JSON`. Correct input and retry. |
| 401 | `UNAUTHORIZED`. Reestablish the session. |
| 403 | `FORBIDDEN`. Hide operations outside the active role. |
| 404 | `ORDER_NOT_FOUND`, `ORDER_ITEM_NOT_FOUND`, `QUOTATION_NOT_FOUND`, `REVIEW_NOT_FOUND`, `VENDOR_PROFILE_NOT_FOUND`, or `ROUTE_NOT_FOUND`. Missing and foreign-owned resources use the same resource error. |
| 409 | `ORDER_STATE_CONFLICT`, `ORDER_TOTAL_OVERFLOW`, `REVIEW_ORDER_NOT_COMPLETED`, or `REVIEW_ALREADY_EXISTS`. Refresh the order/offers or retrieve the existing review. |
| 500/503 | `INTERNAL_SERVER_ERROR`. Invalid persisted data fails closed and rolls back mutations; busy or unavailable service can return 503. |

## Readiness

Implemented and tested in isolated schema-v2 HTTP composition and SQLite tests. The server entry point is not activated. Marketplace, procurement, order workflow, reviews, dashboard reporting and completion history, and AV39 each use explicit runtime approvals. AV39 additionally requires the existing approved schema and server-only configuration. Its strong ETag/If-Match and the existing empty 204 procurement-delete response remain unchanged. DB-02 confirmation, moderation, publication and Migration 003 metrics stay gated. A08 is deferred. No frontend changes are included.
