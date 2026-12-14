# AppNexa Payment Server — Database Schema

Authoritative schema of the payment domain on **Firebase Realtime Database** — the same
production database the panels use. Full machine-readable version:
`database/schema/schema.json`. Rules addendum: `database/rules/payment-server.rules.json`.
Indexes: `database/indexes/indexes.json`.

## Collections overview (spec §13 mapping)

| Spec table | RTDB path | Writer |
| --- | --- | --- |
| users | `users/{uid}` (+ `user/{uid}/…` sub-objects) | panels + server |
| sellers | `developers/{slug}` · `groups/{slug}` · `sellerEarnings/{uid}` | panels + server |
| developers | `developers/{slug}` · `sellerEarnings/{uid}` · `earnings/{trId}` | panels + server |
| payment_gateways | `paymentGateways/{id}` | admin panel + server |
| gateway_credentials | env-only (key NAMES in config rows) | server env |
| payment_sessions | `paymentSessions/{id}` | server |
| payments (legacy) | `payments/{payId}` | panels + server bridge |
| payment_transactions | `paymentTransactions/{txnId}` | panels (create) + server (lifecycle) |
| payment_attempts | `paymentTransactions/{txnId}/stateHistory` + `paymentSessions` | server |
| transactions | `paymentTransactions` (single canonical record) | server |
| ledger_accounts | `ledgerAccounts/{account}` | server |
| ledger_entries | `financialLedger/{entryId}` | server (+ legacy flat rows shared) |
| seller_balances | `sellerEarnings/{uid}` | server |
| developer_balances | `developers/{slug}/balance` (legacy mirror) | server |
| commissions | `commissions/{txnId}` | server |
| payouts | `sellerPayouts/{id}` | server |
| payout_requests | `sellerPayouts/{id}` (status lifecycle) | server |
| refunds | `paymentRefunds/{id}` | server |
| disputes | `paymentDisputes/{id}` | server |
| chargebacks | `paymentDisputes/{id}` kind=chargeback (webhook-driven) | server |
| invoices | `paymentInvoices/{id}` | server |
| webhook_events | `webhookEvents/{gateway}/{eventId}` | server |
| idempotency_keys | `payIdempotency/{key}` | panels + server |
| reconciliation_records | `reconciliationRecords/{runId}` | server |
| fraud_alerts | `fraudAlerts/{id}` | server |
| payment_audit_logs | `paymentAuditLogs/{id}` | server |
| server_logs | `logs/` on disk + control panel ring buffer | server |
| admin_permissions | `platform/admins` + Firebase custom roles | admin |
| payment_settings | `platformCommissionConfig` · `platformFraudConfig` · `platform/paymentServer` | admin + server |

## Key records

**paymentTransactions/{txnId}**
`state` ∈ 13-state machine · `kind` purchase|membership|wallet_topup|subscription ·
`orderId`, `payId` (legacy bridge) · `appId`, `planId` · `userId`, `userEmail`,
`sellerId`, `approvalRouting` · `gateway`, `gatewayRef`, `gatewaySession` · `amount`,
`currency`, `fee`, `refundedAmount` · `idempotencyKey` · `verifiedAt/By` ·
`meta` · `createdAt/updatedAt` · `stateHistory` (append-only attempt trail).

**financialLedger/{entryId}** (append-only)
`type` charge|charge_fee|commission|seller_earning|developer_earning|tax|refund|
refund_commission_reversal|refund_seller_reversal|payout|wallet_topup_credit|wallet_spend|
adjustment|state|… · `account` (named chart: gateway_clearing, platform_cash,
gateway_fees, platform_commission, platform_tax, seller_payable, developer_payable,
buyer_wallet, refunds_out, payouts_out, adjustments) · `direction` debit|credit ·
`amount` + `cents` · `txnId`, `refId`, `party`, `partyRole` · `ts`.

**sellerEarnings/{uid}**
`available` · `pending` · `pendingEntries/{txnId} {amount, clearsAt}` · `lifetime` ·
`currency` — every mutation through an RTDB transaction.

**sellerPayouts/{id}**
`amount`, `currency`, `method {provider, masked}` · `status` requested→approved→
processing→paid (reject releases reserve) · `history` · `paidRef`.

## Invariants (enforced by code + tests + rules)

1. Verified states are written only by the payment server or audited admin action.
2. Ledger rows are append-only; corrections are new reversal entries.
3. Every financial event posts balanced debit/credit legs.
4. Balances move only through RTDB transactions (no negatives, no double-reserve).
5. Refunds never exceed the paid amount; commission reversal is proportional.
6. Payouts transition forward once; rejection releases the reserve.
7. Webhook events are processed exactly once; replays are counted.
8. Idempotency keys guarantee at-most-once execution of payment operations.
9. Gateway secrets never enter the database.
10. Legacy records (`purchases`, `payments`, `purchaseIndex`, `premium`, entitlements,
    archive grants, developer/group balances) are bridged 1:1 — the panels keep working.
