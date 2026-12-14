# Custom Gateway Integration Contract

Build your own payment gateway service and plug it into the payment server with zero code
changes — use the built-in `custom_api` adapter.

## Your service implements

| Endpoint | Method | Request | Response |
| --- | --- | --- | --- |
| `{URL}/init` | POST | `{ txnId, orderId, amount, currency, buyerEmail, callbackUrl, webhookUrl, mode }` | `{ checkoutUrl, gatewayRef }` |
| `{URL}/status/{gatewayRef}` | GET | — | `{ status: "success|failed|pending", amount }` |
| `{URL}/refund` | POST | `{ txnId, gatewayRef, amount, full }` | `{ submitted, gatewayRef }` |
| `{URL}/health` | GET | — | `200` |

## Signing (both directions)

```
X-AppNexa-Signature: v1=<timestamp>.<hex>
hex = HMAC-SHA256(GW_CUSTOM_API_SECRET, `${timestamp}.${rawRequestBody}`)
```

- Your outbound webhooks (`POST {payment-server}/api/v1/webhooks/custom_api`) must carry
  the same header over your raw JSON body, with:
  `{ txnId | orderId, gatewayRef, amount, status: "success"|"failed", eventId? }`
- The payment server signs requests to your service identically; verify it on your side.
- Replay window: ±300 s (timestamp in the header).

## Setup

1. Env: `GW_CUSTOM_API_URL=https://gateway.your-service.tld`, `GW_CUSTOM_API_SECRET=<64 hex>`
2. Control panel → Gateways → Test → enable via Admin Panel (sandbox first).
3. Point your service's payment events at `…/api/v1/webhooks/custom_api`.

Reference implementation of the server side of the contract:
`src/integrations/gateways/custom-api.js`.
