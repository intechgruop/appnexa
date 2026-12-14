# AppNexa Payment Server — Deployment Guide

Choose ONE deployment style. The server is a single Node ≥ 18 process with zero npm
dependencies; it binds `PORT` (default 8787) and should sit behind TLS.

> **EdgeOne Pages note:** EdgeOne Pages hosts **static SPAs**. The payment server is a
> Node process and must run on a Node host (VPS / Docker / container platform). If you
> want the control panel on an EdgeOne subdomain, host `public/` statically there and
> proxy `/api/*` to the Node origin (see §5).

---

## 1. VPS + systemd (recommended for a single dedicated box)

```bash
# 1. files
sudo mkdir -p /opt/appnexa-payment-server && sudo chown appnexa:appnexa $_
unzip server.zip -d /tmp/amsv && cp -r /tmp/amsv/AppNexa-Main-Server/* /opt/appnexa-payment-server/
cd /opt/appnexa-payment-server

# 2. config
cp .env.example .env && node scripts/gen-env.js   # paste into .env
mkdir -p secrets && cp ~/service-account.json secrets/ && chmod 600 .env secrets/service-account.json

# 3. service
sudo cp deployment/appnexa-payment-server.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now appnexa-payment-server
sudo systemctl status appnexa-payment-server

# 4. TLS + proxy (nginx) — adjust server_name + certs
sudo cp deployment/nginx.conf /etc/nginx/conf.d/payment-server.conf
sudo nginx -t && sudo systemctl reload nginx

# 5. connect panels
node scripts/set-server-url.js https://pay.your-domain.com
```

The systemd unit ships hardening (ProtectSystem=strict, NoNewPrivileges, PrivateTmp…).
Update deployments: `git pull`/copy files → `sudo systemctl restart appnexa-payment-server`
(drain time 8 s; in-flight jobs resume via the durable queue).

## 2. Docker / docker-compose

```bash
cp .env.example .env && node scripts/gen-env.js   # fill .env
mkdir -p secrets && cp ~/service-account.json secrets/
docker compose -f deployment/docker-compose.yml up -d --build
docker compose -f deployment/docker-compose.yml logs -f payment-server
```

- Container healthcheck runs `scripts/health-check.js` every 30 s.
- Volumes: `storage/`, `logs/`, `backups/`, `secrets/` (read-only) — backups survive rebuilds.
- The compose file binds `127.0.0.1:8787` — front it with the nginx service (commented)
  or your own proxy. Set `TRUST_PROXY=1` so rate limits/IP logging use `X-Forwarded-For`.

## 3. PM2

```bash
pm2 start deployment/ecosystem.config.js
pm2 save && pm2 startup      # resurrect on boot
pm2 logs appnexa-payment-server
```

Keep `instances: 1` (fork mode): the in-process scheduler + ledger expect one worker.
Scale by running additional instances on separate hosts behind a load balancer with a
shared limiter (nginx `limit_req`), and keep `TRUST_PROXY=1`.

## 4. Container platforms (Railway/Fly/Render/ECS…)

1. Deploy the repo; set env vars from `.env.example` in the platform dashboard.
2. Health check path: `/api/v1/payment/health`.
3. Mount persistent volumes for `logs/`, `storage/`, `backups/` (or point `BACKUP_DIR`
   at the mounted path). Without a volume, backups live in the container filesystem.
4. Ensure the platform passes `X-Forwarded-For` (set `TRUST_PROXY=1`).

## 5. EdgeOne / static front + Node origin

1. Host this repo's `public/` folder on EdgeOne Pages (it is the control panel UI; the
   included `edgeone.json` sets noindex + SPA fallback).
2. Proxy `/api/*` from EdgeOne to your Node origin (EdgeOne console → Rule engine →
   origin-pull for path `/api`), or keep the panel on the Node origin and skip EdgeOne.
3. In `edgeone.json` replace `YOUR-PAYMENT-SERVER-ORIGIN` or remove the example route if
   proxying at the console level.
4. Panels (user/admin/developer/private-store) stay exactly where they are — they only
   need `platform/paymentServer/url` to point at this server.

## 6. Gateway webhook endpoints

Configure in each gateway dashboard:

| Gateway | Webhook / IPN URL |
| --- | --- |
| Stripe | `https://pay.your-domain.com/api/v1/webhooks/stripe` (event: `checkout.session.completed`, `charge.refunded`) |
| PayPal | `…/webhooks/paypal` (`CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED`, customer disputes) |
| SSLCommerz | IPN: `…/payment/ipn/sslcommerz` + success/fail callbacks `…/payment/callback/sslcommerz/{sessionId}` |
| bKash | callback URL is supplied per checkout (`returnUrl`) — no dashboard webhook needed |
| ShurjoPay | IPN: `…/webhooks/shurjopay` |
| aamarPay | success/fail URLs supplied per checkout + verify endpoint used server-side |
| PortWallet | IPN: `…/payment/ipn/portwallet` |
| Razorpay | `…/webhooks/razorpay` (`payment.captured`, `order.paid`, `refund.processed`) |
| Paddle | `…/webhooks/paddle` (`transaction.completed`, adjustments) |
| Custom API | your service → `…/webhooks/custom_api` (signed, see docs/CUSTOM-GATEWAY.md) |

## 7. Monitoring & ops

| Task | How |
| --- | --- |
| Uptime | `scripts/health-check.js https://pay...` in cron/uptime monitor (exit code signals health) |
| Smoke test | `scripts/smoke-test.js https://pay... <CONTROL_PANEL_KEY>` |
| Logs | JSON to stdout (+ `logs/payment-server-YYYY-MM-DD.log` in production); PM2/logrotate managed |
| Backups | scheduled (`BACKUP_INTERVAL_HOURS`, retention) + one-click in control panel |
| Restore | control panel → Backup & Recovery (dry-run → confirm token) |
| Reconciliation | scheduled every 6 h + on-demand; ledger trial balance in control panel |
| Failed jobs | control panel → Queue & Jobs → re-queue dead letters |
| Maintenance | control panel → Settings → maintenance mode (also mirrored to `platform/paymentServer` for the panels) |

## 8. Scaling notes

- Single process handles the default workload comfortably (in-memory rate limits, in-
  process scheduler). The RTDB-backed queue is multi-worker safe (transactions claim jobs).
- Horizontal scale: run N instances behind an LB with a shared limiter; point `BACKUP_DIR`
  at shared storage; keep `instances` off PM2 cluster mode.
- Database growth: `financialLedger` and `paymentAuditLogs` grow unbounded — archive old
  entries to cold storage periodically (export via backup snapshots) and consider trimming
  audit logs older than your compliance window with a maintenance script.

## 9. Rollbacks

Images/zips are immutable artifacts: redeploy the previous zip and restart. DB state is
forward-compatible (the server only writes known paths); the guarded restore exists for
true disaster recovery, not routine rollbacks.
