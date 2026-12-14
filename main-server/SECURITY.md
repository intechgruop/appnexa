# AppNexa Payment Server — Security Documentation

## 1. Trust model

**Core principle: client payment claims are never trusted.** The buyer's browser cannot
make a payment "verified":

- Verified states (`GATEWAY_VERIFIED` and beyond) are written ONLY by the payment server
  after **server-to-server verification with the gateway** (webhook signature, gateway
  status query, or capture API), or by an explicit admin action on manual/bank proofs.
- The RTDB security rules (`database/rules/payment-server.rules.json`) make the
  server-only paths unwritable by clients; the panels' existing rules stay in force.
- The client's legacy `payments.verify()` self-call can only reach `awaiting-approval`;
  final approval + entitlement still require admin/developer action — and with hosted
  gateways enabled the server-driven flow replaces that path entirely.

## 2. Credentials & secrets

| Control | Implementation |
| --- | --- |
| No secrets in the database | `paymentGateways` stores config + **env key names only**; resolveCredentials() reads the server environment |
| AES-256-GCM vault | `src/core/vault.js` — encrypts any DB-stored credential material (`VAULT_KEY`); refuses fields matching `cvv|cvc|card_number|pan…` |
| Secret files | env values may be `file:` references (loaded at call time) |
| Secret hygiene | logger scrubs `pass|secret|token|key|credential|authorization|cvv|card`; control panel displays only SHA-256 fingerprints (last-4) |
| .env permissions | `chmod 600` documented; systemd `EnvironmentFile` / Docker secrets alternatives |
| Forbidden data | raw card numbers / CVV never accepted — hosted/tokenized checkout only (PCI SA-A stance, see §7) |

## 3. Transport & request integrity

- HTTPS enforced by reverse proxy/platform; HSTS set (`max-age=31536000`).
- **Panel HMAC channel**: `HMAC-SHA256(METHOD|PATH|STAMP|NONCE|SHA256(body))` with
  ±300 s timestamp window and a **nonce store** (replay = rejected) — unit-tested.
- **Webhook signatures** per gateway: Stripe `t=…,v1=…` HMAC, Paddle `ts=…;h1=…` HMAC,
  Razorpay `x-razorpay-signature` HMAC, PayPal verification API, and BD gateways
  re-verified server-side against their status/validation APIs (IPN payloads are never
  trusted directly).
- **Webhook replay protection**: event-id claims (`webhookEvents/{gw}/{eventId}`) — a
  replayed event increments `replayCount` and is never re-processed (tested).
- Unsigned/invalid webhooks are rejected (400) **and raise a high-severity fraud alert**.
- CORS restricted to configured origins; `OPTIONS` handled; no credentials wildcard.
- Security headers: nosniff, DENY frames, no-referrer, permissions-policy, no-store in
  production.

## 4. Money integrity controls

| Threat | Control |
| --- | --- |
| Double charging / duplicate payouts | Idempotency keys (claim-once, tested); duplicate payout guard; webhook dedup |
| Amount tampering | checkout amount cross-check + gateway-confirmed amount match — mismatch ⇒ security alert, nothing credited |
| Over-refunding | server-side gross − refunded guard (tested) |
| Balance manipulation | balances move only through RTDB transactions; overdraft impossible; negative adjustment rejected |
| Ledger tampering | append-only rows; DB rules deny updates/deletes; corrections are new reversal entries; trial-balance verification |
| Fake payout "paid" state | paid transitions only from approved/processing; reserve released/committed atomically |
| Illegal state jumps | 13-state machine with strict transition map (tested) |

## 5. Access control

| Surface | Auth |
| --- | --- |
| User APIs | Firebase ID token → role resolved from RTDB (client-sent roles ignored) |
| Admin APIs | admin role + optional IP allowlist (`ADMIN_IP_ALLOWLIST`) |
| Control panel | 64-hex key + optional TOTP 2FA (RFC 6238, ±1 step) + IP allowlist + rate limits |
| Panel→server | HMAC channel (shared `INTERNAL_API_SECRET`) |
| Webhooks | gateway signatures (public routes, strict limits) |

Suspicious activity (velocity, failure storms, amount spikes, replays, unsigned webhooks,
mismatches) writes `fraudAlerts` and alerts platform admins in-app.

## 6. Auditing & recovery

- `paymentAuditLogs` records every state change, gateway config change, refund, payout
  decision, gateway test, backup, restore, security alert — with actor + txn/order refs.
- `webhookEvents` retains raw event summaries per gateway (dedup + investigation).
- Backups: scheduled (configurable interval/retention) + manual; snapshots cover all
  payment-critical paths; **two-phase guarded restore** (dry-run → typed confirmation token).
- Failed webhook deliveries: durable queue with exponential backoff, bounded attempts,
  dead-letter queue with one-click re-drive in the control panel.

## 7. PCI DSS stance (honest scoping)

The payment server is **out of PCI scope by design**: no card data is stored, processed or
transmitted through it — all card capture happens on the gateway's hosted page/tokenized
checkout (Stripe Checkout, PayPal, SSLCommerz hosted, bKash tokenized, …). The server only
stores references (session ids, val_id, paymentID, trxID) and performs server-side status
verification. Your remaining obligations: keep TLS valid, restrict admin access, complete
the applicable SAQ for your gateway usage, and never paste raw card data anywhere.

## 8. Incident playbooks (short)

1. **Suspected stolen control key** → rotate `CONTROL_PANEL_KEY`, restart, review
   `paymentAuditLogs` for `control.*` actions; check IP allowlist.
2. **Webhook replay storm** → control panel → Webhooks: verify `duplicate-ignored`
   actions; fraud alerts auto-raise; optionally block the source IP at the proxy.
3. **Ledger imbalance** → control panel → Ledger: run reconciliation; investigate the
   flagged txn; correct ONLY via adjustment entries.
4. **Gateway outage** → disable the gateway (admin panel/configure); buyers fall back to
   other enabled methods; stuck PROCESSING txns auto-re-verify by the reconcile worker.
5. **Data recovery** → control panel → Backup & Recovery → restore (dry-run first).
6. **Compromise of the host** → rotate ALL env secrets (gateway credentials included),
   rotate `INTERNAL_API_SECRET`/`VAULT_KEY` (note: `VAULT_KEY` rotation invalidates
   vault-encrypted values), review audit trail, restore from backup if needed.

## 9. Reporting vulnerabilities

Do not open public issues for security reports. Contact the AppNexa project owner
directly; include reproduction steps and affected endpoint. Please allow a coordinated
fix window before any disclosure.
