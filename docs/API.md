# FarmFresh Direct — REST API Documentation (`/api/v1`)

All responses use a consistent JSON envelope:
```json
{ "success": true, "data": { ... }, "meta": { "page": 1, "limit": 20, "total": 100, "totalPages": 5 } }
```
Errors return:
```json
{ "success": false, "error": { "code": "ERROR_CODE", "message": "Human readable detail" }, "requestId": "uuid" }
```

Authentication uses `Authorization: Bearer <accessToken>` (15 min TTL) with rotating refresh tokens (`POST /auth/refresh`, 30 day TTL).

## Health
- `GET /health` — Liveness probe
- `GET /ready` — Readiness probe (verifies MongoDB connection state)

## Auth & Customer Profile (`/auth`)
- `POST /auth/otp/request` — Request 6-digit SMS OTP (rate-limited: 8 / 15m)
- `POST /auth/otp/verify` — Verify OTP, register/login customer, issue JWT pair
- `POST /auth/admin/login` — Staff & rider email/password login
- `POST /auth/refresh` — Rotate refresh token (reuse triggers full session revocation)
- `POST /auth/logout` | `POST /auth/logout-all`
- `GET /auth/me` | `PATCH /auth/me` — Profile & order preferences
- `POST /auth/me/fcm-token` — Register push notification device token
- `POST /auth/me/addresses` | `PATCH /auth/me/addresses/:addressId` | `DELETE /auth/me/addresses/:addressId`
- `GET /auth/me/data-export` — DPDP Act 2023 personal data export
- `DELETE /auth/me` — DPDP Act 2023 anonymization & erasure

## Catalog Discovery (`/catalog`) — Redis-cached public endpoints
- `GET /catalog/config` — Public business rules (delivery fee, free threshold, COD rules)
- `GET /catalog/categories`
- `GET /catalog/banners`
- `GET /catalog/coupons`
- `GET /catalog/products?q=&categoryId=&featured=&organic=&inStock=&minPrice=&maxPrice=&sort=&page=&limit=`
- `GET /catalog/products/:idOrSlug`
- `GET /catalog/delivery-slots?date=YYYY-MM-DD` — Includes live remaining capacity

## Cart (`/cart`, Auth required)
- `GET /cart` — Returns server-priced cart (subtotal, discount, tax, delivery fee, warnings)
- `PUT /cart/items` — Add/update item quantity (`quantity: 0` removes)
- `DELETE /cart/items/:productId` | `DELETE /cart`
- `POST /cart/coupon` — Apply or clear coupon code
- `PATCH /cart/checkout-selection`

## Orders, Payments, Support & Notifications (`/orders`)
- `POST /orders/payments/webhook` — Payment gateway webhook (HMAC verified on `rawBody`)
- `POST /orders/checkout` — Idempotent checkout with atomic FEFO stock deduction
- `POST /orders/:id/verify-payment` — Verify Razorpay/Cashfree/Mock HMAC signature
- `GET /orders` | `GET /orders/:id` | `GET /orders/:id/invoice`
- `POST /orders/:id/reorder` — Repopulate cart from previous order
- `POST /orders/:id/cancel` — Self-cancel within configured window (auto-restocks)
- `GET /orders/notifications/me` | `PATCH /orders/notifications/:id/read`
- `POST /orders/support/tickets` | `GET /orders/support/tickets`

## Farmers, Procurement & Quality Receiving (`/farmers`, RBAC protected)
- `GET /farmers` | `GET /farmers/:id` | `POST /farmers` | `PATCH /farmers/:id`
- `GET /farmers/procurements/list` | `POST /farmers/procurements`
- `PATCH /farmers/procurements/:id/status` | `PATCH /farmers/procurements/:id/payment`
- `GET /farmers/quality/inspections`
- `POST /farmers/procurements/:id/receive-inspect` — Records QC, wastage, creates FEFO batches & increments stock atomically

## Inventory & Warehouse Fulfillment (`/inventory`, RBAC protected)
- `GET|POST|PATCH /inventory/categories`
- `GET|POST|PATCH /inventory/products`
- `GET /inventory/batches?expiringSoon=true`
- `GET|POST /inventory/adjustments` — Wastage, damage, expiry & manual corrections
- `GET /inventory/fulfillment/queue`
- `POST /inventory/fulfillment/:orderId/start-picking`
- `POST /inventory/fulfillment/:orderId/pack-verify`

## Delivery Operations & Rider App (`/delivery`, RBAC protected)
- `GET|POST|PATCH /delivery/slots`
- `GET /delivery/riders` | `GET /delivery/dispatch-board` | `GET /delivery/history`
- `POST /delivery/orders/:orderId/assign-rider`
- `GET /delivery/rider/orders` | `POST /delivery/rider/status`
- `POST /delivery/rider/orders/:orderId/pickup` | `.../deliver` | `.../fail`

## Admin Console, Reports & Governance (`/admin`, RBAC protected)
- `GET /admin/dashboard` — KPIs, 30-day revenue trend, alerts
- `GET /admin/customers` | `PATCH /admin/customers/:id/status`
- `GET /admin/orders` | `PATCH /admin/orders/:id/status` | `POST /admin/orders/:id/cancel-refund`
- `GET /admin/support/tickets` | `POST /admin/support/tickets/:id/reply`
- `GET|POST|PATCH /admin/coupons` | `GET|POST|PATCH /admin/banners`
- `GET /admin/reports/:type?format=csv|json&from=&to=` (`sales`, `procurement`, `farmer-purchases`, `inventory`, `wastage`)
- `GET|POST|PATCH /admin/users` — Staff & rider RBAC management
- `GET|PATCH /admin/settings` — Business rules configuration
- `GET /admin/audit-logs` — Immutable system activity log
