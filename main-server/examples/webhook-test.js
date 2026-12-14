#!/usr/bin/env node
/* ============================================================
 * FRONTEND INTEGRATION EXAMPLE — webhook test harness
 * Sends correctly-signed fake/gateway sandbox events to your
 * payment server to verify the pipeline WITHOUT real payments.
 * (Uses your webhook secret — sandbox only.)
 * Usage: node docs/examples/webhook-test.js <baseUrl> <stripeWebhookSecret> <txnId>
 * ============================================================ */
'use strict'
const crypto = require('crypto')
const base = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, '')
const secret = process.argv[3]
const txnId = process.argv[4]

async function sendSignedStripe(event) {
  const body = JSON.stringify(event)
  const ts = Math.floor(Date.now() / 1000)
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')
  const res = await fetch(`${base}/api/v1/webhooks/stripe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${ts},v1=${sig}` },
    body,
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}

async function main() {
  if (!secret || !txnId) { console.error('Usage: node webhook-test.js <baseUrl> <secret> <txnId>'); process.exit(1) }

  // 1) valid success event → should verify the txn (in sandbox the status query may
  //    fail against the fake session id — expected: rejected unless you use real sandbox refs)
  let r = await sendSignedStripe({
    id: `evt_test_${Date.now()}`,
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_fake', payment_status: 'paid', amount_total: 2500, currency: 'usd', metadata: { txnId } } },
  })
  console.log('success event →', r.status, JSON.stringify(r.data))

  // 2) exact replay → must be duplicate-ignored
  const sameEvent = {
    id: 'evt_replay_test',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_replay', payment_status: 'paid', amount_total: 2500, currency: 'usd', metadata: { txnId } } },
  }
  r = await sendSignedStripe(sameEvent)
  console.log('first send  →', r.status, JSON.stringify(r.data))
  r = await sendSignedStripe(sameEvent)
  console.log('replay send →', r.status, JSON.stringify(r.data), '← must say duplicate-ignored')

  // 3) tampered signature → must be rejected + fraud alert
  const ts = Math.floor(Date.now() / 1000)
  const body = JSON.stringify({ id: 'evt_evil', type: 'checkout.session.completed', data: { object: {} } })
  r = await fetch(`${base}/api/v1/webhooks/stripe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${ts},v1=${'0'.repeat(64)}` },
    body,
  })
  console.log('bad signature →', r.status, JSON.stringify(await r.json().catch(() => null)), '← must be rejected')
}
main().catch(e => { console.error(e); process.exit(1) })
