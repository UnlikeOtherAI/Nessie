import { subscribe } from 'node:diagnostics_channel'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { inspectWire, matchesMainLedger } from './g5-study.mjs'
import { syntheticId } from './k08-evidence-payloads.mjs'
import { getK08CallSite } from './k08-native-call-site.mjs'
import { installK08CallSite } from './k08-native-worker-hook.mjs'

installK08CallSite()

const root = process.env.K08_RECEIPT_ROOT
const model = process.env.G4_MODEL
if (!root || !model) throw new Error('Missing local G5 worker instrumentation binding')
const origin = 'http://127.0.0.1:18080'
const maxBytes = 2 * 1024 * 1024
const packets = new WeakMap()
let current

const read = file => {
  try { return JSON.parse(readFileSync(join(root, file), 'utf8')) } catch { return null }
}
function activeCapture() {
  const active = read('active.json')
  if (!active || !/^(?:off|near)-\d{2}-(?:positive|negative)$/u.test(active.key)
    || !syntheticId.test(active.channelId) || !syntheticId.test(active.threadId)
    || !Array.isArray(active.memories) || active.memories.some(memory => !syntheticId.test(memory.id))) return null
  if (current?.active.key !== active.key) current = { active, firstAny: null, firstMain: null, unmatched: 0, closed: false }
  return current
}

subscribe('undici:request:create', ({ request }) => {
  if (String(request.origin) !== origin || request.path !== '/v1/chat/completions') return
  const capture = activeCapture()
  if (!capture || capture.closed) return
  const site = getK08CallSite()
  if (!site) {
    if (!capture.firstAny || !capture.firstMain) capture.unmatched++
    return
  }
  if (site.channelId !== capture.active.channelId || site.threadId !== capture.active.threadId) return
  if (site.role === 'unknown' || !site.runId) {
    if (!capture.firstAny || !capture.firstMain) capture.unmatched++
    return
  }
  if (capture.firstAny && (capture.firstMain || site.role !== 'main')) return
  const packet = { active: capture.active, site, parts: [], bytes: 0, accepted: false, wire: null }
  capture.firstAny ??= packet
  if (site.role === 'main') capture.firstMain ??= packet
  packets.set(request, packet)
})

subscribe('undici:request:bodyChunkSent', ({ request, chunk }) => {
  const packet = packets.get(request)
  if (!packet?.parts) return
  packet.bytes += chunk.byteLength
  if (packet.bytes > maxBytes) packet.parts = null
  else packet.parts.push(Buffer.from(chunk))
})

subscribe('undici:request:bodySent', ({ request }) => {
  const packet = packets.get(request)
  if (!packet?.parts) return
  try {
    const body = JSON.parse(Buffer.concat(packet.parts).toString('utf8'))
    packet.wire = inspectWire(body, packet.active, packet.site.role, model)
  } catch {
    packet.wire = null
  } finally {
    packet.parts = null
  }
})

function settle(request, accepted) {
  const packet = packets.get(request)
  if (packet) packet.accepted = accepted
  packets.delete(request)
}

subscribe('undici:request:headers', ({ request, response }) =>
  settle(request, response.statusCode >= 200 && response.statusCode < 300))
subscribe('undici:request:error', ({ request }) => settle(request, false))

setInterval(() => {
  const finish = read('finish.json')
  if (!finish) return
  const capture = activeCapture()
  if (!capture || capture.closed || capture.active.key !== finish.key) return
  capture.closed = true
  const { firstAny, firstMain } = capture
  const complete = finish.completed === true && capture.unmatched === 0
    && [firstAny, firstMain].every(packet => packet?.accepted && packet.site.runId === finish.runId && packet.wire?.valid)
    && matchesMainLedger(firstMain?.wire, finish.mainLedger)
  const receipt = complete
    ? { key: finish.key, status: 'observed', runId: finish.runId, model, firstAnyRole: firstAny.site.role,
      firstAny: firstAny.wire, firstMain: firstMain.wire }
    : { key: finish.key, status: 'missing', runId: finish.runId,
      reason: 'First request, typed memory ledger, or provider acceptance could not be reconciled' }
  try {
    writeFileSync(join(root, `observation-${finish.key}.json`), JSON.stringify(receipt) + '\n', { flag: 'wx' })
  } catch {
    // The journey reports a missing wire receipt if the observer cannot persist one.
  }
}, 300).unref()
