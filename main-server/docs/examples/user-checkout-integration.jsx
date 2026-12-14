/* ============================================================
 * FRONTEND INTEGRATION EXAMPLE — User Panel CheckoutForm
 * Handles the central payment server's hosted-checkout handoff.
 * Drop-in replacement for the `pay()` flow in CheckoutForm
 * (user panel src/components/Payment.jsx). Works with the
 * EXISTING api.pay.* engine (no backend changes needed).
 * ============================================================ */
import { api } from '../lib/api'
import { useToast } from '../lib/store'

export async function payWithServerCheckout({ app, plan, method, coupon, onStep }) {
  const toast = useToast()
  try {
    onStep('creating')                       // 1 — create the order/txn
    const user = await api.auth.me()
    const init = plan
      ? await api.pay.createCheckout({
          kind: 'membership', planId: plan.id, amount: plan.price,
          gateway: method, coupon, idempotencyKey: `${user.uid}:membership:${plan.id}:${coupon || ''}`,
        })
      : await api.pay.createCheckout({
          kind: 'purchase', orderId: null, amount: app.price, gateway: method,
          appId: app.id, sellerId: app.sellerId || null,
          idempotencyKey: `${user.uid}:purchase:${app.slug}:${coupon || ''}`,
        })

    const { txn, checkout } = init

    if (checkout.kind === 'manual') {
      // 2a — manual/bank/rocket: show instructions, buyer submits proof
      onStep('manual', checkout)
      return { mode: 'manual', txnId: txn.id }
    }

    if (checkout.kind === 'server-checkout') {
      // 2b — hosted gateway: ask the payment server for the checkout URL
      onStep('redirecting')
      const r = await fetch(checkout.checkoutEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(checkout.payload),
      })
      const data = await r.json()
      if (!r.ok || !data.ok) throw new Error(data?.error?.message || 'Checkout failed')
      // Stripe/PayPal/Paddle/SSLCommerz/bKash/… → gateway hosted page
      window.location.href = data.data.checkoutUrl
      return { mode: 'hosted', sessionId: data.data.sessionId }
    }

    // custom gateway adapter may return checkout-js params (Razorpay style)
    if (checkout.method === 'checkout-js' && checkout.checkoutParams) {
      onStep('checkout-js', checkout.checkoutParams)
      return { mode: 'checkout-js', params: checkout.checkoutParams, txnId: txn.id }
    }

    throw new Error('Unsupported checkout kind: ' + checkout.kind)
  } catch (e) {
    toast(e.message, 'err')
    onStep('error')
    throw e
  }
}

/* ---- return-leg handler: call this on your payment result page ----
   The gateway redirects back to /payment/result?order=<orderId>&status=…
   The PANEL does not verify anything: it only displays state. The payment
   server has already verified via webhook/callback and advanced the order
   (awaiting-approval / verified / failed). Fetch the order and render:      */
export async function renderPaymentResult(orderId) {
  const r = await api.payments.order(orderId)   // existing owner-only fetch
  return r                                       // { order, entitlement }
}
