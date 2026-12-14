# Gateway Integration Guide

Every adapter lives in `src/integrations/gateways/`. A gateway is **never marked
operational** until (a) its environment credentials exist on the payment server and
(b) the connection test (`GET /api/v1/payment/health/:gateway` or the control panel
Test button) passes. There is no mock success path anywhere in this server.

Sandbox vs live: each gateway config (`paymentGateways/{id}.mode`) is `sandbox` or
`live`. Live mode additionally requires `PAYMENT_MODE=gateway` on this server.

---

## Bangladesh gateways

### bKash — Tokenized Checkout (official)
- Console: https://developer.bka.sh → merchant credentials
- Env keys: `GW_BKASH_APP_KEY`, `GW_BKASH_APP_SECRET`, `GW_BKASH_USERNAME`, `GW_BKASH_PASSWORD`
- Flow: token grant → create → hosted bkashURL → callback → **server-side execute + payment/status query** (the callback alone is never trusted)
- Sandbox base `https://tokenized.sandbox.bka.sh`, live `https://tokenized.pay.bka.sh`
- Validate: one sandbox payment end-to-end; check the callback executes and status query confirms.
- Refunds: supported via `/tokenized/checkout/payment/refund`.

### SSLCommerz (official)
- Panel: https://developer.sslcommerz.com/registration/
- Env keys: `GW_SSLCOMMERZ_STORE_ID`, `GW_SSLCOMMERZ_STORE_PASSWORD`
- Flow: session API → GatewayPageURL → IPN + success callbacks → **val_id validation API** (server-side truth)
- Sandbox `https://sandbox.sslcommerz.com`, live `https://securepay.sslcommerz.com`
- Configure IPN URL in the SSLCommerz panel: `https://pay.your-domain.com/api/v1/payment/ipn/sslcommerz`
- Channels: the SSLCommerz hosted page exposes VISA/Mastercard/**bKash/Nagad/Rocket/Upay** per your merchant agreement — one integration, many channels.
- Refunds: merchant refund API supported.

### Nagad — Merchant Checkout (official pattern; validate in your sandbox)
- Onboarding: https://developer.nagad.com.bd (per-merchant provisioning)
- Env keys: `GW_NAGAD_MERCHANT_ID`, `GW_NAGAD_PRIVATE_KEY`, `GW_NAGAD_PUBLIC_KEY` (RSA keys, `file:` references supported)
- Flow: initialize (RSA-signed/encrypted payload) → redirect → callback (encrypted status) → **server-side order Query** confirms
- Sandbox `https://api.sandbox.nagad.com.bd`, live `https://api.nagad.com.bd`
- ⚠ Nagad provisions the exact contract per merchant. Validate the initialize/query
  calls in YOUR sandbox before enabling live; adjust the payload mapping if your
  onboarding pack differs. Status in the registry: official pattern, sandbox-validation required.

### Rocket (DBBL) — via aggregator or manual
- **Honest support:** Rocket does not publish a self-service direct merchant API.
- Automated Rocket processing = SSLCommerz's Rocket channel (recommended). Configure
  SSLCommerz and buyers will see Rocket automatically inside its hosted page.
- Direct Rocket payments = manual proof flow: buyer sends to your Rocket merchant
  number with the txn reference, submits the TrxID as proof, admin verifies
  (`POST /api/v1/payments/:id/manual-verify { reference }`).

### Upay — merchant API (validate in sandbox)
- Env keys: `GW_UPAY_MERCHANT_ID`, `GW_UPAY_API_KEY` (+ optional `apiBaseUrl` config per merchant provisioning)
- Adapter implements init → hosted redirect → callback → server-side status query with
  a configurable base URL. The exact endpoint contract is provisioned with your Upay
  merchant onboarding — validate in sandbox before live (registry marks `official: false`).
- Alternative today: enable Upay via the SSLCommerz channel.

### ShurjoPay (official)
- Panel: https://shurjopay.com.bd
- Env keys: `GW_SHURJOPAY_USERNAME`, `GW_SHURJOPAY_PASSWORD` (+ optional `apiBaseUrl`)
- Flow: gettoken → do-pay → checkout_url → callback/IPN → **server-side verification endpoint**
- Sandbox `https://mmp.sandbox.shurjopayment.com`, live `https://mmp.shurjopayment.com`

### aamarPay (official)
- Panel: https://aamarpay.com
- Env keys: `GW_AAMARPAY_STORE_ID`, `GW_AAMARPAY_SIGNATURE_KEY`
- Flow: form POST `request.php` → hosted page → success/fail callbacks → **server-side `/api/v1/verify`** (callbacks re-verified; never trusted directly)
- Sandbox `https://sandbox.aamarpay.com`, live `https://secure.aamarpay.com`

### PortWallet (validate in sandbox)
- Panel: https://portwallet.com
- Env keys: `GW_PORTWALLET_APP_KEY`, `GW_PORTWALLET_APP_SECRET`
- Flow: invoice/create (signed) → hosted checkout → IPN → **invoice detail verification**
- Registry marks `official: false` — the v2 signature scheme must be validated against
  your merchant docs before live.

---

## International gateways

### Stripe (official)
- Dashboard: https://dashboard.stripe.com/apikeys + Developers → Webhooks
- Env keys: `GW_STRIPE_SECRET_KEY` (sk_live_/sk_test_), `GW_STRIPE_WEBHOOK_SECRET` (whsec_…), `GW_STRIPE_PUBLISHABLE_KEY`
- Flow: Checkout Sessions API → hosted page → webhook `checkout.session.completed` + **session status query** server-side
- Webhook endpoint: `https://pay.your-domain.com/api/v1/webhooks/stripe`
  (subscribe `checkout.session.completed`, `charge.refunded`)
- Refunds: `/v1/refunds` from the admin API. Split payments (Method A): Stripe Connect
  supported — set `SPLIT_PAYMENT_PROVIDER=stripe_connect` (split intents recorded;
  execute per your Connect agreement).

### PayPal (official)
- Dashboard: https://developer.paypal.com/dashboard/applications
- Env keys: `GW_PAYPAL_CLIENT_ID`, `GW_PAYPAL_CLIENT_SECRET`, `GW_PAYPAL_WEBHOOK_ID`
- Flow: Orders v2 create → approve link → **server-side capture** (APPROVED orders are captured by THIS server, never the browser) → webhook verification via PayPal's `/v1/notifications/verify-webhook-signature`
- Sandbox base automatic (`mode: sandbox` → api-m.sandbox.paypal.com)
- Webhook: `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED`, dispute events
- Refunds: captures refund API.

### Paddle Billing (official — eligibility-restricted)
- Dashboard: https://developer.paddle.com + Paddle → Notifications
- Env keys: `GW_PADDLE_API_KEY`, `GW_PADDLE_WEBHOOK_SECRET`
- **Eligibility:** Paddle is Merchant-of-Record — it processes YOUR first-party products
  only (AppNexa official apps, memberships). Third-party marketplace seller sales and
  commission splits are NOT eligible through Paddle; the adapter hard-rejects transactions
  carrying a sellerId. Use Stripe/PayPal/BD gateways for marketplace sales.
- Webhook signature: `ts=…;h1=…` HMAC — verified natively.

### Razorpay (official, India)
- Dashboard: https://dashboard.razorpay.com → API keys + Webhooks
- Env keys: `GW_RAZORPAY_KEY_ID`, `GW_RAZORPAY_KEY_SECRET`, `GW_RAZORPAY_WEBHOOK_SECRET`
- Flow: order create → checkout.js (client) → webhook `payment.captured`/`order.paid` + server-side payment fetch verify. `checkoutParams` returned to the panel for checkout.js.

### Payoneer — PAYOUTS ONLY
- **Not a checkout gateway.** `createCheckout` intentionally rejects; buyers can never
  select it.
- Payout workflows: partner account → `GW_PAYONEER_PARTNER_ID`, `GW_PAYONEER_USERNAME`,
  `GW_PAYONEER_PASSWORD`; `executePayout` implements the official Payouts API
  (oauth2 → POST /payouts/execute). Use for seller payout settlement where your Payoneer
  partner agreement allows; otherwise mark payouts paid manually (paidRef recorded).
- Docs: https://www.payoneer.com/developers/payouts-api/

### Bank Transfer & Manual (built-in, no credentials)
- Configure instructions/bank fields in the admin panel (masked account number only).
- Buyer submits proof (TrxID) → admin verifies with the payment reference — every
  verification audited. Ideal fallback channel.

### Custom API gateway
- Your own signed integration; contract + signing in `docs/CUSTOM-GATEWAY.md`.
- Env keys: `GW_CUSTOM_API_URL`, `GW_CUSTOM_API_SECRET`.

---

## Enabling a gateway (checklist)

1. Put credentials in the payment server environment → restart.
2. Control panel → Gateways → **Test** → must report OK (real API call).
3. Admin Panel → Payments → Gateways → enable, set `sandbox`, limits, currency.
4. Run a full sandbox purchase (checkout → pay → webhook/callback → COMPLETED).
5. Flip `mode` to `live` in the admin panel (requires `PAYMENT_MODE=gateway`).
6. Repeat a small real transaction and reconcile (control panel → reconciliation).

## Unsupported / intentionally-absent items (documented, not faked)

| Item | Status |
| --- | --- |
| Rocket direct merchant API | does not exist publicly — aggregator or manual |
| Payoneer buyer checkout | impossible — payouts only |
| Paddle marketplace splits | not eligible under Paddle MoR model |
| Upay/PortWallet live without sandbox validation | blocked until you validate (honest `official: false` + health note) |
| Mock payment success in production | impossible — `PAYMENT_MODE=gateway` enforced; sandbox mode still uses gateway sandbox APIs |
| Stored card data / CVV | refused by vault guard — hosted/tokenized only |
