# AppNexa Payment Server — API Documentation

Base URL: `https://pay.your-domain.com` · All responses JSON:
`{ ok: true, data, ts }` or `{ ok: false, error: { code, message } }`.

## Authentication channels

| Channel | How | Used by |
| --- | --- | --- |
| **Firebase ID token** | `Authorization: Bearer <idToken>` | Browser panels / user APIs |
| **Panel HMAC** | `X-AppNexa-Stamp`, `X-AppNexa-Nonce`, `X-AppNexa-Signature` = HMAC-SHA256(secret, `METHOD|PATH|STAMP|NONCE|SHA256(body)`) + `X-AppNexa-Uid/Role/Email` | The main AppNexa server → payment server |
| **Control key** | `X-AppNexa-Key: <CONTROL_PANEL_KEY>` (+ `X-AppNexa-Totp` when 2FA enabled) | Server Control Panel |
| **Dev auth** | `X-Dev-User`, `X-Dev-Role` (only `NODE_ENV=development` + `DEV_AUTH=1`) | Local testing |
| **Gateway signatures** | Per-gateway (Stripe-Signature, Paddle-Signature, x-razorpay-signature, PayPal verification API, IPN re-verification) | Webhooks |

Every route is rate-limited (general 300/min, checkout-verify-webhook 30/min by default).
Pagination: `?limit=` (max per route documented inline). Errors: 400 bad request,
401 unauthenticated, 403 forbidden, 404 missing, 409 conflict/state, 422 unprocessable
(incl. verification failures), 429 rate-limited, 502 gateway error, 503 maintenance.

---

## 1. Client contract (panels' shared payment engine)

### GET /api/v1/payment/health
Public. Server heartbeat used by the Admin Panel "test" button.
```json
{ "ok": true, "data": { "status": "ok", "service": "appnexa-payment-server", "version": "1.0.0",
  "uptimeSeconds": 1234, "mode": "gateway", "gateways": { "stripe": "ok", "bkash": "missing-env", "manual": "manual" },
  "gatewaysOk": 8, "currency": "USD" } }
```
Gateway values: `ok` (credentials present) · `missing-env` · `manual` · `payout-only`.

### GET /api/v1/payment/health/:gateway
Public. Runs the gateway's `healthCheck` (real API call with its credentials):
`{ ok, message, mode }`.

### POST /api/v1/payment/checkout
Public + strict rate limit. Creates a hosted checkout session for an existing
transaction/order. Amount is cross-checked against the stored record — any mismatch
raises a security alert and 422.

Request (either `txnId` from the new engine, or legacy `orderId`):
```json
{ "txnId": "txn_xxx", "gateway": "bkash", "buyerEmail": "buyer@example.com" }
```
Response:
```json
{ "ok": true, "data": { "sessionId": "sess_xxx", "txnId": "…", "orderId": "…",
  "gateway": "bkash", "mode": "sandbox", "amount": 25, "currency": "BDT",
  "checkoutUrl": "https://tokenized.sandbox.bka.sh/…", "gatewayRef": "paymentID" } }
```
Manual/bank gateways return `method: "manual-instructions"` with instructions instead of a URL.

### GET /api/v1/payment/callback/:gateway/:sessionId
Public. Browser redirect target after hosted checkout. Verifies with the gateway
server-side and 302-redirects to the panel result page (`?order=…&status=success|pending|fail`).

### POST /api/v1/payment/ipn/:gateway
Public + strict. Server-to-server IPN intake (form posts, e.g. SSLCommerz, aamarPay,
PortWallet). Signature/verification handled inside the adapter; returns 202 when queued
for retry.

### POST /api/v1/webhooks/:gateway
Public + strict. Primary gateway event intake (JSON webhooks). Pipeline:
signature verify → event-id dedup → dispatch (verified / failed / refund / dispute)
→ processed. Replays return `action: "duplicate-ignored"`. Failures return 202
`queued-for-retry` (durable queue, bounded retries, dead letters in control panel).

---

## 2. Payments REST

### POST /api/v1/payments/create · user
Create a transaction (`Idempotency-Key` header or `idempotencyKey` body respected).
```json
{ "kind": "purchase|membership|wallet_topup|subscription", "orderId": "opt",
  "amount": 25, "currency": "USD", "gateway": "stripe", "appId": "opt", "planId": "opt" }
```
Runs fraud preflight (velocity/failure/amount rules can block).
→ `201 { txnId, state: "CREATED", amount, currency }`.

### POST /api/v1/payments/verify · user · strict
**Server-side verification with the gateway.** Client claims carry no weight; the server
re-verifies through the adapter and only then runs
`GATEWAY_VERIFIED → (seller routing | APPROVED) → settle → grant → COMPLETED`.
Body: `{ "txnId": "…", …gateway-specific refs (sessionId/paymentID/val_id/orderId/…) }`
→ `{ txn, alreadyVerified?, routed }`. Duplicate calls are idempotent.

### GET /api/v1/payments/:id · user
Owner (or admin) view: `{ txn (masked), invoice, ledger? (admins) }`.

### GET /api/v1/payments/history · user
Buyer transaction list: `?limit=50`.

### POST /api/v1/payments/:id/manual-verify · admin · strict
Manual/bank/rocket proof verification. Body: `{ "reference": "TRX-123" }` (required).
Drives the same verified → settled → granted pipeline, audited with the reference.

### POST /api/v1/payments/:id/fail · admin
`{ "note": "reason" }` → marks FAILED (audited).

---

## 3. Refunds

| Method & path | Auth | Description |
| --- | --- | --- |
| `POST /api/v1/refunds/create` | user | `{ txnId, amount?, reason }` → full refund when amount omitted; over-refund blocked; state → REFUND_PENDING |
| `GET /api/v1/refunds/:id` | user | owner / related seller / admin |
| `POST /api/v1/admin/refunds/:id/send` | admin | submit to the gateway API (status → processing) |
| `POST /api/v1/admin/refunds/:id/confirm` | admin | record gateway confirmation → completes refund, posts reversal ledger entries, deducts seller balance, revokes entitlement on full refunds |
| `POST /api/v1/admin/refunds/:id/reject` | admin | `{ note }` — releases REFUND_PENDING |

A refund is **completed only on gateway confirmation** (webhook `refund.*` events auto-confirm).

---

## 4. Wallet

| Method & path | Auth | Description |
| --- | --- | --- |
| `GET /api/v1/wallet/balance` | user | `{ balance, currency }` |
| `GET /api/v1/wallet/transactions` | user | wallet ledger rows |
| `POST /api/v1/wallet/spend` | user · strict | atomic debit; overdraft impossible |

Wallet top-ups are normal `wallet_topup` transactions — credited automatically after
gateway verification.

---

## 5. Payouts

| Method & path | Auth | Description |
| --- | --- | --- |
| `POST /api/v1/payouts/request` | user · strict | atomic reserve; min payout enforced; identical in-flight payout blocked |
| `GET /api/v1/payouts/history` | user | own payouts |
| `GET /api/v1/payouts/eligibility` | user | min-payout check |
| `POST /api/v1/admin/payouts/:id/decide` | admin · strict | `approve | reject | process | paid` (`paidRef` recorded) |

---

## 6. Wallet of seller/developer views

| Method & path | Auth | Description |
| --- | --- | --- |
| `GET /api/v1/sellers/earnings` | user | gross/commission/net, available/pending/lifetime, payouts, refunds, avg order |
| `GET /api/v1/sellers/transactions` | user | per-order commission breakdown |
| `GET /api/v1/sellers/commissions` | user | commission history |
| `GET /api/v1/developers/me` · `/developers/earnings` · `/developers/sales` | user | developer profile + legacy + engine balances, sales revenue |

---

## 7. Identity, users, catalog, orders, licenses, subscriptions, support

| Method & path | Auth | Description |
| --- | --- | --- |
| `GET /api/v1/auth/me` · `POST /api/v1/auth/verify` | user | identity + role from RTDB |
| `GET /api/v1/auth/admin-check` | admin | control panel sign-in check |
| `GET /api/v1/users/me` | user | profile + wallet |
| `GET/POST/DELETE /api/v1/users/me/payout-methods` | user | masked bank/MFS payout methods |
| `GET/PUT /api/v1/users/me/billing` | user | billing record |
| `GET /api/v1/products` · `/products/:slug` | public | catalog proxy (status: published only) |
| `GET /api/v1/categories` | public | taxonomy from siteConfig |
| `GET /api/v1/orders` · `/orders/:id` · `GET /api/v1/admin/orders` | user/admin | order views |
| `GET /api/v1/downloads/entitlement?dlId=` | user | entitlement gate for downloads (audited) |
| `GET /api/v1/licenses` · `POST /api/v1/licenses/reveal` | user | license list + archive password reveal (entitlement-gated, logged) |
| `GET /api/v1/subscriptions/plans` · `/mine` | public/user | membership plans |
| `POST /api/v1/subscriptions/checkout` | user · strict | membership checkout txn (admin routing) |
| `GET /api/v1/notifications` · `POST /:id/read` · `/read-all` | user | payment notification inbox |
| `POST /api/v1/support/tickets` · `GET` · `POST /:id/reply` | user | payment support tickets |
| `POST /api/v1/admin/notifications/test` | admin | channel test (in-app/email/sms) |

---

## 8. Admin API (payment management)

| Method & path | Description |
| --- | --- |
| `GET /api/v1/admin/dashboard` | totals: revenue, transactions, refunds, payouts, commission, seller payables, gateway + server status |
| `GET /api/v1/admin/transactions?state&gateway&userId&from&to` | search/filter |
| `GET /api/v1/admin/transactions/:id` | full detail + refunds + invoices + ledger rows + sessions |
| `GET /api/v1/admin/gateways` | adapter list + credential status + config |
| `POST /api/v1/admin/gateways/configure` | enable/disable, sandbox/live, limits, fees, instructions (validates credentials before enabling) |
| `POST /api/v1/admin/gateways/:id/test` | connection test (updates connectionStatus) |
| `DELETE /api/v1/admin/gateways/:id` | delete config |
| `GET/POST /api/v1/admin/commission-config` | global/per-seller/per-product/per-category, tax, min payout, settlement delay, auto-deliver |
| `GET /api/v1/admin/sellers` | seller balances |
| `GET /api/v1/admin/payouts` · `POST …/decide` | payout queue management |
| `GET /api/v1/admin/refunds` · `POST …/send|confirm|reject` | refund management |
| `GET /api/v1/admin/disputes` · `POST …/resolve|evidence` | dispute management |
| `GET /api/v1/admin/fraud-alerts` · `POST …/:id/resolve` | fraud queue |
| `GET /api/v1/admin/ledger` | ledger rows + trial balance |
| `GET /api/v1/admin/audit-logs` | audit trail |
| `GET /api/v1/admin/reconciliation` · `POST …/run` | reconciliation runs |
| `GET /api/v1/admin/analytics?from&to` | aggregation + CSV |
| `GET/POST /api/v1/admin/server-config` | paymentServer node (url, maintenance, processing) |
| `GET/POST /api/v1/admin/backups` | backup list/create |
| `GET /api/v1/admin/recovery/status` | recovery posture (DB reachability, latest backup, ledger, queue) |
| `GET /api/v1/admin/storage/evidence` | dispute evidence records |

---

## 9. Server Control Panel API (`X-AppNexa-Key`)

| Method & path | Description |
| --- | --- |
| `GET /api/v1/control/status` | deep status (DB, workers, queue, ledger, maintenance, uptime) |
| `GET /api/v1/control/gateways` · `POST /gateways/:id/test` | credential status + live connection test |
| `GET /api/v1/control/webhooks` | per-gateway event stats + recent events |
| `GET /api/v1/control/queue` · `POST /queue/retry-dead` · `POST /queue/reclaim` | job queue ops |
| `GET /api/v1/control/logs` | audit trail + live ring buffer |
| `GET /api/v1/control/monitor/run` | failed-transaction monitor pass |
| `GET /api/v1/control/workers` | worker runs/intervals/errors |
| `POST /api/v1/control/reconciliation/run` | full reconciliation pass |
| `GET /api/v1/control/ledger/trial-balance` | debit vs credit per account |
| `GET /api/v1/control/idempotency/purge` | purge expired claims |
| `POST /api/v1/control/maintenance` | toggle maintenance/processing (runtime + RTDB) |
| `GET/POST /api/v1/control/backups` | list/create backups |
| `POST /api/v1/control/restore` | two-phase guarded restore (dry-run → confirmToken → execute) |

---

## 10. Error codes

| Code | Meaning |
| --- | --- |
| `GATEWAY_DISABLED` / `GATEWAY_NOT_CONFIGURED` | gateway cannot be used (honest state) |
| `LIVE_MODE_BLOCKED` | live checkout while PAYMENT_MODE != gateway |
| `TXN_NOT_PENDING` / `TXN_NOT_VERIFIABLE` | illegal state for the operation |
| `ILLEGAL_TRANSITION` | state machine rejection |
| `NOT_VERIFIED` | gateway did not confirm the payment — nothing credited |
| `AMOUNT_MISMATCH` | gateway amount ≠ transaction amount — escalated |
| `FRAUD_BLOCKED` | preflight rule blocked the request |
| `IDEMPOTENT_IN_FLIGHT` | same idempotency key currently processing |
| `OVER_REFUND` / `REFUND_STATE_INVALID` | refund guards |
| `INSUFFICIENT_FUNDS` / `NEGATIVE_BALANCE` / `RESERVE_FAILED` | wallet/payout guards |
| `GATEWAY_ERROR` | upstream gateway HTTP/network failure (502) |
| `MAINTENANCE` | server in maintenance mode (503) |
