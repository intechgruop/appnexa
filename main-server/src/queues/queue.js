/* ============================================================
 * AppNexa Payment Server — JOB QUEUE
 * Durable in-RTDB queue with visibility timeout, attempts and
 * dead-letter. Used for webhook retries and deferred work.
 * (No broker dependency — the RTDB itself is the durable store;
 * for very high volume, deploy multiple workers behind the same
 * queue — transactions guarantee single-consumer execution.)
 * ============================================================ */
'use strict'
const { db, push } = require('../database/db')
const { now } = require('../core/util')
const log = require('../core/logger')

const QUEUE_PATH = 'paymentQueue'
const DEFAULTS = { maxAttempts: 8, visibilityMs: 5 * 60e3 }

let processing = false

async function enqueue({ type, payload = {}, runAt = 0, maxAttempts = DEFAULTS.maxAttempts, dedupeKey = null }) {
  const d = db()
  if (dedupeKey) {
    const existing = await d.get(`${QUEUE_PATH}/dedupe/${dedupeKey}`)
    if (existing && existing.jobId) return { jobId: existing.jobId, deduped: true }
    await d.set(`${QUEUE_PATH}/dedupe/${dedupeKey}`, { jobId: null, at: now() })
  }
  const id = d.pushKey()
  await d.set(`${QUEUE_PATH}/jobs/${id}`, {
    id, type, payload,
    attempts: 0, maxAttempts,
    runAt: runAt || now(),
    claimedAt: null, claimedBy: null,
    status: 'pending',
    lastError: null,
    createdAt: now(),
  })
  if (dedupeKey) await d.set(`${QUEUE_PATH}/dedupe/${dedupeKey}`, { jobId: id, at: now() })
  log.debug('queue:enqueue', { type, jobId: id })
  return { jobId: id, deduped: false }
}

/** claim one runnable job (atomic via transaction) */
async function claimJob(workerId = `w-${process.pid}`) {
  const d = db()
  const jobs = await d.get(`${QUEUE_PATH}/jobs`)
  if (!jobs) return null
  const runnable = Object.values(jobs)
    .filter(j => j && j.status === 'pending' && (j.runAt || 0) <= now())
    .sort((a, b) => (a.runAt || 0) - (b.runAt || 0))[0]
  if (!runnable) return null
  const res = await d.runTransaction(`${QUEUE_PATH}/jobs/${runnable.id}/claimedAt`, cur => {
    if (cur) return undefined // already claimed
    return now()
  })
  if (!res.committed) return null
  await d.updateRoot({
    [`${QUEUE_PATH}/jobs/${runnable.id}/claimedBy`]: workerId,
    [`${QUEUE_PATH}/jobs/${runnable.id}/attempts`]: (runnable.attempts || 0) + 1,
    [`${QUEUE_PATH}/jobs/${runnable.id}/status`]: 'claimed',
  })
  return { ...runnable, attempts: (runnable.attempts || 0) + 1 }
}

async function complete(jobId) {
  await db().updateRoot({
    [`${QUEUE_PATH}/jobs/${jobId}/status`]: 'completed',
    [`${QUEUE_PATH}/jobs/${jobId}/completedAt`]: now(),
    [`${QUEUE_PATH}/jobs/${jobId}/claimedAt`]: null,
  })
}

async function fail(job, error, { retryDelayMs = 60e3 } = {}) {
  const attempts = job.attempts || 1
  const exhausted = attempts >= (job.maxAttempts || DEFAULTS.maxAttempts)
  const backoff = retryDelayMs * Math.pow(2, Math.min(attempts, 5))
  await db().updateRoot({
    [`${QUEUE_PATH}/jobs/${job.id}/status`]: exhausted ? 'dead' : 'pending',
    [`${QUEUE_PATH}/jobs/${job.id}/lastError`]: String(error.message || error).slice(0, 300),
    [`${QUEUE_PATH}/jobs/${job.id}/runAt`]: now() + backoff,
    [`${QUEUE_PATH}/jobs/${job.id}/claimedAt`]: null,
    ...(exhausted ? { [`${QUEUE_PATH}/jobs/${job.id}/deadAt`]: now() } : {}),
  })
  if (exhausted) log.error('queue:job-dead', { jobId: job.id, type: job.type, error: error.message })
}

/** reclaim stale-claimed jobs (crashed workers) */
async function reclaimStale() {
  const d = db()
  const jobs = await d.get(`${QUEUE_PATH}/jobs`)
  let reclaimed = 0
  for (const j of Object.values(jobs || {})) {
    if (j && j.status === 'claimed' && j.claimedAt && now() - j.claimedAt > DEFAULTS.visibilityMs) {
      await d.updateRoot({ [`${QUEUE_PATH}/jobs/${j.id}/status`]: 'pending', [`${QUEUE_PATH}/jobs/${j.id}/claimedAt`]: null })
      reclaimed++
    }
  }
  return { reclaimed }
}

async function stats() {
  const jobs = (await db().get(`${QUEUE_PATH}/jobs`)) || {}
  const list = Object.values(jobs)
  return {
    total: list.length,
    pending: list.filter(j => j.status === 'pending').length,
    claimed: list.filter(j => j.status === 'claimed').length,
    completed: list.filter(j => j.status === 'completed').length,
    dead: list.filter(j => j.status === 'dead').length,
  }
}

/**
 * worker loop — processes `type → handler` jobs; safe to run in the
 * same process as the API server (default) or standalone.
 */
function startWorker(handlers, { intervalMs = 3000, batchSize = 5 } = {}) {
  processing = true
  let timer = null
  async function tick() {
    if (!processing) return
    try {
      for (let i = 0; i < batchSize; i++) {
        const job = await claimJob()
        if (!job) break
        const handler = handlers[job.type]
        try {
          if (!handler) throw new Error(`no handler for job type "${job.type}"`)
          await handler(job.payload, job)
          await complete(job.id)
        } catch (e) {
          await fail(job, e)
        }
      }
      await reclaimStale()
    } catch (e) {
      log.warn('queue:worker-tick-failed', { error: e.message })
    }
    timer = setTimeout(tick, intervalMs)
    if (timer.unref) timer.unref()
  }
  tick()
  return () => { processing = false; clearTimeout(timer) }
}

module.exports = { enqueue, claimJob, complete, fail, reclaimStale, stats, startWorker }
