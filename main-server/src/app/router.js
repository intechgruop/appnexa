/* ============================================================
 * AppNexa Payment Server — ROUTER
 * Tiny dependency-free router with :param patterns and per-route
 * option flags (auth requirements, strict rate limit).
 * ============================================================ */
'use strict'
const { now } = require('../core/util')

function createRouter() {
  const routes = []
  return {
    add(method, pattern, handler, opts = {}) {
      // flexible arg order: (pattern, handler, opts) or (pattern, opts, handler)
      if (typeof handler === 'object' && typeof opts === 'function') {
        const tmp = handler
        handler = opts
        opts = tmp
      }
      const keys = []
      const regex = new RegExp('^' + pattern
        .replace(/\/+$/, '')
        .replace(/:[A-Za-z0-9_]+/g, (m) => { keys.push(m.slice(1)); return '([^/]+)' })
        + '/?$')
      routes.push({ method: method.toUpperCase(), regex, keys, handler, opts, pattern })
    },
    get(p, h, o) { this.add('GET', p, h, o) },
    post(p, h, o) { this.add('POST', p, h, o) },
    put(p, h, o) { this.add('PUT', p, h, o) },
    patch(p, h, o) { this.add('PATCH', p, h, o) },
    delete(p, h, o) { this.add('DELETE', p, h, o) },
    match(method, pathname) {
      for (const r of routes) {
        if (r.method !== method.toUpperCase()) continue
        const m = r.regex.exec(pathname)
        if (!m) continue
        const params = {}
        r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]) })
        return { ...r, params }
      }
      return null
    },
    list() { return routes.map(r => ({ method: r.method, pattern: r.pattern, auth: r.opts.auth || 'public', strict: !!r.opts.strict })) },
  }
}

/* response helpers */
function ok(res, data, meta) {
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ ok: true, data, ...(meta ? { meta } : {}), ts: now() }))
}
function created(res, data) { res.statusCode = 201; ok(res, data) }
function accepted(res, data) { res.statusCode = 202; ok(res, data) }

module.exports = { createRouter, ok, created, accepted }
