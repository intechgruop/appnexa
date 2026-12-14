# AppNexa Payment Server

**Centralized, production-oriented payment server for the AppNexa digital marketplace.**
One authoritative payment engine serving the User Panel, Seller/Developer Panel, Admin Panel
and the main AppNexa server — with real gateway integrations, an immutable double-entry
ledger, idempotent processing, automatic settlement, payouts, refunds, disputes, fraud
detection, reconciliation, backups and a dedicated Server Control Panel.

```
User Panel ─┐                          ┌── bKash · Nagad · Rocket · Upay
Seller ─────┤  →  AppNexa MAIN SERVER ─┼── SSLCommerz · ShurjoPay · aamarPay · PortWallet
Developer ──┤      (THIS PROJECT)      ├── Stripe · PayPal · Paddle · Razorpay
Admin ──────┘                          └── Bank Transfer · Manual · Custom API
                    │
                    ├── Firebase RTDB (same production DB as the panels)
                    ├── Double-entry financial ledger (append-only)
                    └── Server Control Panel (/ — dark enterprise dashboard)
```

---

## What this server actually does

| Capability | Status |
| --- | --- |
| Centralized payment processing engine (13-state machine, server-only verification) | ✔ implemented, E2E-tested |
| 16 gateway adapters (BD + international) with sandbox/live modes | ✔ implemented |
| Webhook intake with per-gateway signature verification + replay protection | ✔ implemented, tested |
| Durable webhook retry queue (bounded exponential backoff, dead letters) | ✔ implemented |
| Double-entry ledger (balanced debit/credit legs, append-only, trial balance) | ✔ implemented, tested |
| Idempotency (claim-once payment operations, webhook event dedup) | ✔ implemented, tested |
| Commissions (global / per-seller / per-product / per-category, tax modes) | ✔ implemented, tested |
| Seller/developer earnings, settlement delay clearing, legacy balance sync | ✔ implemented, E2E-tested |
| Refunds (full/partial, gateway-confirmed only, proportional reversals) | ✔ implemented, E2E-tested |
| Disputes & chargebacks (webhook-driven auto-open, evidence, resolution) | ✔ implemented |
| Wallet (verified top-ups, atomic spends, adjustments) | ✔ implemented, E2E-tested |
| Payouts (atomic reserve, approve/process/paid, duplicate guard) | ✔ implemented, E2E-tested |
| Invoices (sequential INV-xxxxxx, auto-issued) | ✔ implemented |
| Fraud detection (velocity, failure storm, amount spike, replay, mismatch) | ✔ implemented, tested |
| Reconciliation (ledger trial balance + gateway re-verify of stuck payments) | ✔ implemented |
| Notifications (in-app RTDB + email SMTP + SMS provider, pluggable) | ✔ implemented |
| Server Control Panel (status, gateways, webhooks, queue, logs, backups, maintenance) | ✔ implemented |
| Backup & recovery (scheduled snapshots, retention, guarded two-phase restore) | ✔ implemented |
| Legacy panel compatibility bridge (purchases/payments/entitlements/premium) | ✔ implemented, E2E-tested |
| Zero runtime dependencies (Node ≥ 18 built-ins only) | ✔ no `npm install` needed |

**Honest limitations (documented, not faked):**

- **Rocket** has no public self-service merchant API. Automated Rocket processing runs
  through an aggregator (SSLCommerz Rocket channel); direct Rocket payments use the
  manual proof + admin verification flow. See `docs/GATEWAYS.md § Rocket`.
- **Payoneer** is integrated as a **payout-workflow provider only** — it is not a checkout
  gateway by design.
- **Paddle** (Merchant-of-Record) is restricted to first-party AppNexa products; third-party
  seller payouts through Paddle are not possible under Paddle's model.
- **Upay / PortWallet** adapters follow their documented patterns but require validation in
  YOUR merchant sandbox before live mode (`official: false` in the registry).

---

## Quick start (local, 60 seconds)

```bash
cp .env.example .env                       # set DB_DRIVER=memory for local play
node database/seed/seed.js                 # demo data (memory driver only)
DEV_AUTH=1 node src/index.js               # server on http://localhost:8787
open http://localhost:8787/                # Server Control Panel
```

Test it:

```bash
npm test                # 20 unit tests
npm run test:integration   # 12-step end-to-end payment lifecycle (memory driver)
node scripts/smoke-test.js http://localhost:8787
```

## Quick start (production, Firebase)

```bash
# 1. secrets
node scripts/gen-env.js                   # → paste the generated block into .env

# 2. Firebase: create a service account and download the JSON
#    Firebase console → Project settings → Service accounts → Generate new private key
#    Save as secrets/service-account.json ; set FIREBASE_DB_URL in .env

# 3. apply DB rules + indexes (one-time, see INSTALLATION.md § Firebase)
#    database/rules/payment-server.rules.json  +  database/indexes/indexes.json

# 4. run migrations (idempotent)
node database/migrations/001-seed-payment-baseline.js

# 5. start (PM2 / systemd / Docker — see DEPLOYMENT.md)
pm2 start deployment/ecosystem.config.js

# 6. connect the panels (one command — health-checked)
node scripts/set-server-url.js https://pay.your-domain.com
```

After step 6 the **existing AppNexa panels hand hosted-gateway checkouts to this server**
(they already read `platform/paymentServer/url`) — no panel rebuild required.

---

## Repository layout

```
AppNexa-Main-Server/
├── src/
│   ├── app/          HTTP server + router + bootstrap
│   ├── config/       configuration loader (.env, validation)
│   ├── core/         logger, errors, vault (AES-256-GCM), HMAC signer, rate limiter,
│   │                 TOTP, validation, audit trail, notifier, utilities
│   ├── middleware/   context, security headers, CORS, body parsing, auth, rate limits
│   ├── database/     Firebase RTDB REST client (service-account JWT), drivers
│   ├── services/     payment engine, ledger, commissions, settlement, entitlements,
│   │                 invoices, wallet, refunds, disputes, payouts, fraud,
│   │                 reconciliation, idempotency, health
│   ├── modules/      18 API modules (auth, users, sellers, developers, products,
│   │                 categories, orders, downloads, licenses, subscriptions,
│   │                 payments, notifications, support, admin, analytics, storage,
│   │                 backup, recovery) — 106 routes total
│   ├── integrations/ gateway adapters + hardened HTTP client
│   ├── queues/       durable RTDB-backed job queue
│   ├── workers/      settlement, reconciliation, monitoring, backups, expiry + scheduler
│   ├── routes/       route registry
│   └── utils/
├── public/           Server Control Panel (dark enterprise UI, no build step)
├── database/         schema, migrations, indexes, security rules, seed
├── scripts/          gen-env, set-server-url, health-check, smoke-test
├── tests/            unit tests (node:test) + 12-step E2E lifecycle
├── deployment/       docker-compose, systemd unit, nginx conf, PM2 ecosystem
├── docs/             GATEWAYS, TESTING, FIXES, CUSTOM-GATEWAY, SCHEMA, examples
└── storage/, logs/   runtime artifacts (gitignored)
```

## Security model (short version — full: SECURITY.md)

- **Client claims are never trusted.** Only the payment server (webhook/callback verified
  against the gateway) or an explicit admin action can enter a verified state.
- **No secrets in the database.** Gateway credentials live in the server environment (or
  `file:` references); the DB stores only env key names. Raw card data / CVV is refused by
  the vault guard.
- **Money moves only through atomic RTDB transactions** — balances cannot go negative and
  cannot be double-spent (verified by tests).
- **The ledger is append-only** — corrections are new reversal entries; historical entries
  are never edited.
- **Every webhook is signature-verified** (Stripe/Paddle/Razorpay HMAC, PayPal verification
  API, SSLCommerz/bKash/ShurjoPay/aamarPay/PortWallet server-side re-verification) and
  replay-protected (event-id claims + timestamp windows + nonce store for panel calls).
- **Control panel** is protected by a 64-hex key, optional TOTP 2FA, IP allowlist and rate
  limiting; all actions are audited.

## Documentation

| File | Contents |
| --- | --- |
| `INSTALLATION.md` | Step-by-step setup (Firebase, secrets, rules, first run) |
| `DEPLOYMENT.md` | VPS / Docker / systemd / PM2 / EdgeOne / scaling / monitoring |
| `API_DOCUMENTATION.md` | Every endpoint (106 routes) with request/response shapes |
| `SECURITY.md` | Threat model, controls, PCI stance, incident playbooks |
| `docs/GATEWAYS.md` | Per-gateway setup: credentials, webhooks, sandbox validation, unsupported items |
| `docs/TESTING.md` | Test suite guide + gateway sandbox validation checklist |
| `docs/FIXES.md` | Payment issues found in the existing panels and how this server repairs them |
| `docs/SCHEMA.md` | Full RTDB schema + invariants |
| `docs/CUSTOM-GATEWAY.md` | Build your own signed gateway integration |
| `docs/examples/` | Frontend integration snippets (user checkout hand-off, admin config, webhook test) |
| `patches/` | Optional drop-in improvement for the User Panel checkout (hosted gateways) |

## License

UNLICENSED — proprietary to the AppNexa project owner.
