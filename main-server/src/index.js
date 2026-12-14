/* ============================================================
 * AppNexa Payment Server — BOOTSTRAP
 * ============================================================ */
'use strict'
const { start } = require('./app/server')
const { startWorkers } = require('./workers')

// start background workers, then the HTTP server
startWorkers()
start()
