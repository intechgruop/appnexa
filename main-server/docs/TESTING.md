# Testing & Validation Guide

## 1. Test suites (all runnable, zero dependencies)

```bash
npm test                     # 20 unit tests (node:test): state machine, commission math
                             # (incl. floating-point cents), refund splits, payout
                             # eligibility, ledger balance invariants, idempotency
                             # claim-once, webhook dedup, Stripe/Paddle/generic HMAC
                             # signatures + replay rejection, panel signer + nonce
                             # replay, AES-GCM vault round-trip + forbidden-data
                             # guard, TOTP, validation guards, rate limiter, queue
                             # lifecycle, pushId uniqueness/ordering, fraud velocity
                             # rule, 16-adapter registry contract, credential
                             # honesty (missing env keys)

npm run test:integration     # 12-step E2E lifecycle against the in-memory driver,
                             # full HTTP server: health → manual checkout → admin
                             # verification → settlement (seller 22.5 / commission
                             # 2.5 on a 25 sale) → balanced ledger → invoice →
                             # partial refund (seller deduction) → payout lifecycle
                             # (duplicate blocked, approve→paid) → signed webhook +
                             # replay protection → wallet top-up + spend → dashboard
                             # → reconciliation → audit trail → control panel
                             # (status/gateways/backup)

node scripts/smoke-test.js http://localhost:8787 <controlKey>   # against a running server
node scripts/health-check.js http://localhost:8787              # uptime probe
```

The E2E suite uses `DB_DRIVER=memory` — it never touches Firebase.

## 2. What the tests prove

| Property | Test |
| --- | --- |
| Buyers can never self-verify (`PENDING → APPROVED` illegal) | state machine test |
| Money math is cent-exact (0.1 @ 10% = 0.01) | commission test |
| Every ledger event posts balanced debit/credit legs | ledger test |
| An idempotency key executes the operation exactly once; failures release the claim | idempotency test |
| Replayed webhooks never re-process; tampered bodies rejected | signature + dedup tests |
| Panel HMAC replays rejected via nonce store | signer test |
| Encrypted vault round-trips; raw card fields refused | vault test |
| Wallet/payout reserves cannot go negative or double-reserve | E2E payout flow |
| Over-refunding blocked; seller deduction proportional | E2E refund flow |
| Dead-lettered webhooks can be re-driven | queue tests |

## 3. Gateway sandbox validation checklist (per gateway — REQUIRED before live)

For each gateway you enable, run this checklist in its **sandbox**:

- [ ] Credentials present → control panel Test → OK (real API call)
- [ ] Create checkout via `POST /api/v1/payment/checkout` → hosted URL returned
- [ ] Complete payment in the sandbox → webhook/callback arrives → event shows
      `processed` in control panel → txn `COMPLETED`
- [ ] Buyer order shows `verified` + entitlement granted (panels unchanged)
- [ ] Invoice `INV-…` issued; commission record written
- [ ] Refund via admin API (or gateway dashboard) → `refund.*` event → refund
      completed, seller balance deducted
- [ ] Duplicate webhook delivery → `duplicate-ignored`
- [ ] Tampered/unsigned webhook → rejected + fraud alert raised
- [ ] Server restart mid-flow → stuck PROCESSING txn re-verified by reconcile worker
- [ ] Ledger trial balance still balanced afterwards

Only after ALL checkboxes pass for a gateway: switch `mode` to `live` in the admin panel
and repeat one small real transaction. Document the sandbox date in your ops notes.

## 4. Load testing (basic)

```bash
# rough throughput probe (tune to your host; RTDB is the bottleneck)
node -e "
const base='http://localhost:8787'
let ok=0, n=200
Promise.all(Array.from({length:n},(_,i)=>
  fetch(base+'/api/v1/payment/health').then(r=>{if(r.ok)ok++}).catch(()=>{})
)).then(()=>console.log(ok+'/'+n+' ok'))
"
```

Expect the health route (no DB fan-out) to answer in single-digit ms locally; checkout
routes are intentionally stricter-limited (30/min/IP default). For serious load tests use
k6/autocannon against staging with sandbox gateways — checkout makes real gateway calls.

## 5. Database recovery testing (quarterly)

1. Control panel → Backup & Recovery → create backup.
2. On a staging copy: `POST /api/v1/control/restore { file, dryRun: true }` → review plan.
3. Execute restore with the returned `confirmToken` → verify paymentCounts and a sample
   transaction + its ledger rows.
4. Record the exercise in your ops log (RPO = latest backup; interval default 24 h).

## 6. Security testing suggestions

- Replay the same Stripe webhook twice → second must be `duplicate-ignored`.
- Sign a payload with a wrong secret → 400 + fraud alert.
- Call `POST /api/v1/payments/:id/manual-verify` as a non-admin → 403.
- Try `DB_DRIVER=memory NODE_ENV=production node src/index.js` → refuses to start.
- Send checkout with a mismatched amount → 422 + security alert, nothing credited.
- Hit checkout 40×/min from one IP → 429 after the strict limit.
