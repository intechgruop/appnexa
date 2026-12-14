/* ============================================================
 * AppNexa Payment Server — HTTP SERVER (app factory)
 * Pipeline: context → security headers → CORS → OPTIONS → body →
 *   rate limit → static assets → route match → auth → maintenance →
 *   handler → error handler.
 * ============================================================ */
'use strict'
const http = require('http')
const fs = require('fs')
const path = require('path')
const { createRouter, ok } = require('./router')
const mw = require('../middleware')
const { config, validateConfig } = require('../config')
const { notFound } = require('../core/errors')
const { paymentHealth } = require('../services/health')
const log = require('../core/logger')

function registerRoutes(router) {
  const { register } = require('../routes')
  register(router)
}

function createApp() {
  const problems = validateConfig()
  if (problems.length) {
    log.error('CONFIGURATION PROBLEMS — refusing to start in production until fixed:')
    for (const p of problems) log.error(`  - ${p}`)
    if (config.isProduction) throw new Error(`Invalid configuration: ${problems.join('; ')}`)
  }
  const router = createRouter()
  registerRoutes(router)

  const server = http.createServer(async (req, res) => {
    mw.context(req, res)
    mw.securityHeaders(req, res)
    mw.cors(req, res)
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return }
    try {
      await mw.readBody(req)
      if (!req.url.startsWith('/api/')) return serveStatic(req, res, router)
      mw.rateLimit(req, res, { strict: isStrictRoute(req.url) })
      const route = router.match(req.method, req.url.split('?')[0])
      if (!route) throw notFound(`No route: ${req.method} ${req.url.split('?')[0]}`)
      await mw.authenticate(req)
      applyAuthRequirements(req, route)
      await mw.maintenanceGate(req)
      if (route.opts.adminAllowlist) mw.checkAdminAllowlist(req)
      await route.handler(req, res, route.params)
      log.info('http', { id: req.id, method: req.method, url: req.url.split('?')[0], status: res.statusCode, durationMs: Date.now() - req.startedAt, uid: req.auth?.uid || null, mode: req.auth?.mode })
    } catch (e) {
      mw.errorHandler(req, res, e)
    }
  })
  return { server, router }
}

function isStrictRoute(url) {
  return /checkout|verify|webhooks|ipn|callback|refunds\/create|payouts\/request/.test(url)
}

function applyAuthRequirements(req, route) {
  const level = route.opts.auth || 'public'
  if (level === 'public') return
  if (level === 'user') mw.requireUser(req)
  if (level === 'admin') mw.requireAdmin(req)
  if (level === 'control') {
    if (req.auth.mode !== 'control-key') {
      // fall back to admin-level firebase/panel auth for admin UIs
      mw.requireAdmin(req)
      mw.checkAdminAllowlist(req)
    }
  }
}

/* ---------- static control panel ---------- */
const PUBLIC_DIR = path.resolve(process.cwd(), 'public')
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain' }
function serveStatic(req, res, router) {
  let urlPath = req.url.split('?')[0]
  if (urlPath === '/api') return ok(res, { service: 'appnexa-payment-server', version: require('../../package.json').version, health: '/api/v1/payment/health' })
  if (urlPath === '/healthz' || urlPath === '/ready') return ok(res, { ok: true })
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '')
  let fp = path.join(PUBLIC_DIR, safe === '/' ? 'index.html' : safe)
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    if (fs.existsSync(path.join(PUBLIC_DIR, 'index.html'))) fp = path.join(PUBLIC_DIR, 'index.html')
    else throw notFound('Not found')
  }
  const ext = path.extname(fp).toLowerCase()
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream')
  res.setHeader('Cache-Control', ext === '.html' ? 'no-store' : 'public, max-age=300')
  fs.createReadStream(fp).pipe(res)
}

function start() {
  const { server } = createApp()
  server.listen(config.port, () => {
    log.info(`AppNexa Payment Server listening on :${config.port} (${config.nodeEnv}, mode=${config.paymentMode}, driver=${config.dbDriver})`)
    log.info(`Control panel: ${config.publicUrl}/  ·  Health: ${config.publicUrl}/api/v1/payment/health`)
  })
  // graceful shutdown
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      log.info(`${sig} received — shutting down gracefully`)
      server.close(() => process.exit(0))
      setTimeout(() => process.exit(0), 8000).unref()
    })
  }
  process.on('unhandledRejection', (e) => log.error('unhandledRejection', { error: e?.message || String(e) }))
  return server
}

module.exports = { createApp, start, registerRoutes }
