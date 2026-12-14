# AppNexa Payment Server — Installation Guide

This guide takes you from zero to a running, panel-connected payment server.

---

## 1. Requirements

| Component | Requirement |
| --- | --- |
| Node.js | **≥ 18.17** (built-in `fetch`, `crypto`, `test` runner) — Node 20/22 LTS recommended |
| Database | Firebase Realtime Database (the same one your panels already use) |
| Firebase credentials | Service account JSON with RTDB + Token Verification permissions |
| Host | Any Node host: VPS, Docker, container platform. **EdgeOne Pages static hosting is not enough for the Node process** (see DEPLOYMENT.md § EdgeOne) |
| TLS | HTTPS in production (reverse proxy or platform TLS) — gateway webhooks require it |

**Zero npm dependencies** — you do not run `npm install`. Everything uses Node built-ins.

---

## 2. Unpack

```bash
unzip server.zip && cd AppNexa-Main-Server
node --version        # must be ≥ 18.17
```

---

## 3. Configure the environment

```bash
cp .env.example .env
node scripts/gen-env.js        # generates INTERNAL_API_SECRET, CONTROL_PANEL_KEY, VAULT_KEY…
```

Edit `.env`:

| Variable | What to set |
| --- | --- |
| `PUBLIC_URL` | `https://pay.your-domain.com` (where this server is reachable) |
| `CORS_ORIGIN` | Your panel origins, comma-separated: `https://shop.your-domain.com,https://admin.your-domain.com` (or `*` to start, tighten later) |
| `FIREBASE_DB_URL` | `https://app-nexa-3f41d-default-rtdb.firebaseio.com` |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | `./secrets/service-account.json` |
| `DB_DRIVER` | `firebase` (production) — `memory` is **forbidden in production** and the server refuses to start |
| `PAYMENT_MODE` | `gateway` (production; `sandbox` blocks live mode) |
| `INTERNAL_API_SECRET`, `CONTROL_PANEL_KEY`, `VAULT_KEY` | generated 64-hex values |
| `ADMIN_IP_ALLOWLIST` | your office/VPN IPs (optional but recommended) |
| `CONTROL_PANEL_TOTP_SECRET` | optional 2FA for the control panel (from gen-env output) |

```bash
mkdir -p secrets && chmod 700 secrets
# place your Firebase service account JSON at secrets/service-account.json
chmod 600 .env
```

> **Firebase service account:** Firebase console → Project settings →
> Service accounts → Generate new private key → save the JSON.
> It grants RTDB read/write + ID-token verification scopes.

---

## 4. Apply database rules and indexes (one-time)

1. Firebase console → **Realtime Database → Rules** → merge the contents of
   `database/rules/payment-server.rules.json` into your existing rules
   (keep the panels' rules; add the new server-only paths) → **Publish**.
2. Add the `.indexOn` entries from `database/indexes/indexes.json` to the same rules
   (or paste them in the marked section) → **Publish**.

> The payment server connects with the Admin SDK and **bypasses** client rules — that is
> what makes server-side verification untouchable by buyers.

---

## 5. Run the migration (idempotent)

```bash
node database/migrations/001-seed-payment-baseline.js
```

Seeds `platformCommissionConfig` (10% commission, 7-day settlement, min payout 25) and
`platformFraudConfig` — existing values are never overwritten.

---

## 6. Start the server

```bash
node src/index.js
# → AppNexa Payment Server listening on :8787 (production, mode=gateway, driver=firebase)
```

Verify:

```bash
curl https://pay.your-domain.com/api/v1/payment/health
node scripts/health-check.js https://pay.your-domain.com
node scripts/smoke-test.js https://pay.your-domain.com <CONTROL_PANEL_KEY>
```

For process management (systemd / Docker / PM2) see `DEPLOYMENT.md`.

---

## 7. Connect the panels (one command)

```bash
node scripts/set-server-url.js https://pay.your-domain.com
```

This health-checks the server and writes `platform/paymentServer/url` in the RTDB —
the node your Admin/User panels already read. From that moment:

- The Admin Panel → Payment Control Center → **Gateway test** reaches this server.
- Hosted gateways become usable by buyers (the panels' shared engine hands
  checkout off to `POST /api/v1/payment/checkout`).
- Maintenance mode / processing toggles from the Admin Panel propagate live.

---

## 8. Configure gateways

1. Open the **Server Control Panel** (`https://pay.your-domain.com/`), paste
   `CONTROL_PANEL_KEY`, check **Gateways** — each gateway shows which env keys are missing.
2. Put the real merchant credentials into the server environment (`.env` or real env vars
   in systemd/Docker). Per-gateway instructions: `docs/GATEWAYS.md`.
3. Restart the server, press **Test** per gateway until it reports OK.
4. In the **Admin Panel → Payment management → Gateways**: enable the gateway, choose
   sandbox first, run a sandbox transaction, then switch to live
   (live requires `PAYMENT_MODE=gateway` on this server).

> A gateway is never marked operational until credentials exist **and** the connection
> test passes. There is no mock success path — `PAYMENT_MODE=sandbox` still verifies
> through the gateway sandbox APIs.

---

## 9. Point gateway webhooks

Configure each gateway's webhook/IPN URL to:

```
POST https://pay.your-domain.com/api/v1/webhooks/<gateway>
```

Example mapping: `stripe`, `paypal`, `sslcommerz` (IPN), `bkash` (callback via checkout),
`shurjopay` (IPN), `aamarpay` (callback), `portwallet` (IPN), `razorpay`, `paddle`,
`custom_api`. Exact steps per gateway: `docs/GATEWAYS.md`.

---

## 10. Post-install checklist

- [ ] `GET /api/v1/payment/health` returns `ok` over HTTPS
- [ ] `scripts/smoke-test.js` passes all checks
- [ ] Rules + indexes published in Firebase
- [ ] Migration ran; Admin Panel → Payment → Server status shows this server reachable
- [ ] At least one gateway tested OK in sandbox; a sandbox purchase verified end-to-end
- [ ] Backups scheduled (`BACKUP_ENABLED=true`) and one manual backup taken from the control panel
- [ ] `ADMIN_IP_ALLOWLIST` set (if you use admin API from fixed IPs)
- [ ] `CORS_ORIGIN` narrowed to your panel domains
- [ ] Admin account password changed (`admin@admin.com` default in the panels must be rotated)

You're done. Continue with `docs/GATEWAYS.md` for merchant credentials and
`docs/TESTING.md` for the validation checklist before going live.
