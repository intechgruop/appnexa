/* ============================================================
 * FRONTEND INTEGRATION EXAMPLE — Admin Panel gateway management
 * Talks to the payment server's admin API (HMAC channel or a
   thin proxy that adds the signature server-side).
 * ============================================================ */

const PAY = 'https://pay.your-domain.com'

// 1) List gateways with honest credential status
export async function listGateways() {
  const r = await fetch(`${PAY}/api/v1/admin/gateways`, { headers: authHeaders() })
  const { data } = await r.json()
  // data.items: [{ id, name, enabled, mode, connectionStatus, missingEnv, lastTest… }]
  return data.items
}

// 2) Configure a gateway (enable sandbox first, live after validation)
export async function configureGateway(id, patch) {
  const r = await fetch(`${PAY}/api/v1/admin/gateways/configure`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, ...patch }),   // { enabled, mode, currency, minAmount… }
  })
  return (await r.json()).data.gateway
}

// 3) Run the connection test (real API call on the payment server)
export async function testGateway(id) {
  const r = await fetch(`${PAY}/api/v1/admin/gateways/${id}/test`, {
    method: 'POST', headers: authHeaders(),
  })
  const { data } = await r.json()
  // { ok, message, mode } → surface in the UI; connectionStatus updates to 'verified' on success
  return data
}

// 4) Commission configuration (global / per-seller / per-product / per-category)
export async function saveCommission(cfg) {
  await fetch(`${PAY}/api/v1/admin/commission-config`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),   // { defaultCommissionPct, taxPct, taxMode, minPayout, settlementDelayDays, perSeller, perProduct, perCategory }
  })
}

// 5) Dashboard KPIs (same numbers as the server control panel)
export async function dashboard() {
  const r = await fetch(`${PAY}/api/v1/admin/dashboard`, { headers: authHeaders() })
  return (await r.json()).data   // grossVolume, commission, refunds, payouts, gatewaysActive…
}

function authHeaders() {
  // PRODUCTION: sign with X-AppNexa-Stamp/Nonce/Signature (HMAC, INTERNAL_API_SECRET)
  // from your backend proxy — never expose the secret to browsers.
  // DEV ONLY:
  return { 'X-Dev-User': 'u_admin', 'X-Dev-Role': 'admin' }
}
