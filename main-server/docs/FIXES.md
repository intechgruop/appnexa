# Payment-Related Issues in the Existing Panels — and How This Server Repairs Them

Audited against the delivered panel packages (`user/`, `admin/`, `developer/`,
`private-store/`, shared `payment-engine.js` v1.0 + `firebase-core.js` legacy payments).
The server is designed to fix these **without breaking or rewriting the panels**.

---

## 1. Buyer-side "verification" trusts the client (critical)

**Where:** `firebase-core.js → paymentsApi.verify(orderId, outcome)` — the browser passes
`'success'` and the order moves `pending → awaiting-approval` with **no gateway involved**.
Any signed-in buyer can push any order through this gate.

**Repair:** the payment server is the only writer of verified states. The legacy call can
still reach `awaiting-approval`, but money truth (`GATEWAY_VERIFIED`, settlement,
entitlement) now comes exclusively from server-side gateway verification (webhooks,
status queries, capture APIs) or audited admin verification of manual proofs. With hosted
gateways enabled, buyers go through the server's hosted checkout — the self-verify path
becomes irrelevant for gateway orders.

## 2. Hosted gateways could never take money

**Where:** panels' `buildCheckoutInstructions()` throws
`"requires the central payment server URL to be configured"` — the referenced
`backend/server.js` was never shipped. `connectionStatus` stayed `server-required`
forever; Stripe/bKash/SSLCommerz etc. were placeholders.

**Repair:** this IS the missing server, implementing the exact contract
(`GET /api/v1/payment/health`, `POST /api/v1/payment/checkout`) plus real adapters for 16
gateways. `scripts/set-server-url.js` flips `platform/paymentServer/url` and hosted
checkout starts working with no panel rebuild.

## 3. No real gateway credentials handling

**Where:** gateway configs were shells; no webhook intake existed at all.

**Repair:** credential resolution from server env only (fingerprints in UI), per-gateway
webhook routes with signature verification + replay protection, honest
`connectionStatus`/health per gateway, enable-guards (can't enable without credentials).

## 4. Legacy purchase flow had no ledger, commissions, payouts

**Where:** old `grantOrder()` wrote developer/group balances inline with a hard-coded 10%
commission and no double-entry trail.

**Repair:** every order — legacy or new — settles through the same engine: commission
config (global/per-seller/per-product/per-category + tax modes) → `sellerEarnings` +
legacy `developers/{slug}/balance`, `groups/{slug}/balance`, `earnings/{trId}` mirrors →
balanced double-entry ledger rows. Tested: 25 sale → 2.5 commission → 22.5 seller.

## 5. No refunds/disputes machinery

**Where:** the legacy UI could revoke entitlements but had no gateway-confirmed refund
flow; the shared engine's refund math existed client-side only.

**Repair:** full refund lifecycle (create → send to gateway → confirm via webhook/API →
reversal entries → seller deduction → entitlement revocation on full refunds), dispute
auto-open on chargeback webhooks, evidence storage, audited resolution.

## 6. Idempotency existed client-side only

**Where:** `createTransactionIdempotent` in the shared engine protects transaction
creation, but webhook dedup, checkout sessions, and payout reserves had no protection.

**Repair:** server-side idempotency everywhere: payment create (`Idempotency-Key`),
webhook event claims, payout duplicate guard, atomic reserves. Claim-once semantics are
unit-tested.

## 7. `.indexOn` gaps and rule drift

**Where:** panels' rules include server-only assumptions but indexes for the payment
paths were incomplete (`payments.verify` already had an index-related fix note for
`/purchases`).

**Repair:** `database/indexes/indexes.json` lists every payment-path index; the rules
addendum locks server-written paths read-only for clients. Publishing both is part of
INSTALLATION step 4.

## 8. "Seller earnings can't be self-inflated" — enforced server-side now

**Where:** the shared engine already guarded payout requests client-side.

**Repair:** the server re-enforces every guard (available-balance math, min payout,
settlement delay, reserve atomicity) in RTDB transactions — client-side checks are now
pure UX.

## 9. No automatic systems

**Where:** settlement release existed as an admin-invoked client function only.

**Repair:** workers run on schedule: settlement release (30 min), reconciliation (6 h),
failed/stuck monitoring (5 min), expiry of stale sessions/txns (10 min), backups
(configurable), idempotency purge — all visible and controllable in the control panel.

## 10. No server ops surface

**Where:** `serverStatus()` in the admin panel probed health but nothing behind it existed.

**Repair:** the control panel + `/api/v1/control/*` (status, gateways with live tests,
webhook events, queue with dead-letter re-drive, logs, backups, two-phase guarded
restore, maintenance mode mirrored to `platform/paymentServer`).

---

## Optional panel patch (no rebuild required to benefit)

The delivered `patches/user-panel-checkout-form.jsx` shows the small change for the User
Panel's `CheckoutForm` to handle `checkout.kind === 'server-checkout'` (POST to
`checkoutEndpoint` → redirect to `checkoutUrl`) and manual-instruction rendering. Apply
it when convenient; until then the legacy flow + server verification still protects every
payment, and hosted checkout can be triggered through `PaymentInfo`/engine flows that
already read `platform/paymentServer/url`.
