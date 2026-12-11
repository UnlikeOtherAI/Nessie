import { subscribe } from 'node:diagnostics_channel'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { k08Fixture } from './k08-evidence-fixture.mjs'
import { fixture as scopedFixture, plan as scopedPlan } from './scoped-reader-fixture.mjs'
import { createK08EvidenceCapture, hasK08Query } from './k08-evidence-capture.mjs'
import { syntheticId } from './k08-evidence-payloads.mjs'
import { getK08CallSite } from './k08-native-call-site.mjs'
import { installK08CallSite } from './k08-native-worker-hook.mjs'
import { createStrataTokenOffsets } from './strata-token-offsets.mjs'

installK08CallSite()

const scoped = process.env.G4_NATIVE_STUDY === 'scoped-reader'
const fixture = scoped ? scopedFixture : k08Fixture
const root = process.env.K08_RECEIPT_ROOT
const model = process.env.G4_MODEL
const tokenizer = process.env.G4_TOKENIZER_PIN
const tokenize = createStrataTokenOffsets({ python: process.env.G4_PYTHON,
  source: process.env.G4_STRATA_TOKENIZER, pack: process.env.G4_TOKENIZER_PACK, tokenizer })
const openai = 'http://127.0.0.1:18080'
const packets = new WeakMap()
const activeCases = new Map()
const maxWireBytes = 2 * 1024 * 1024

const read = (name) => {
  try { return JSON.parse(readFileSync(join(root, name), 'utf8')) } catch { return null }
}

function activeCase() {
  const active = read('active.json')
  const selected = active && scoped && scopedPlan.find(row => row.key === active.key)
  if (!active || (scoped ? !selected : !/^(?:active|expired)(?:-empty)?$/u.test(active.key))
    || !syntheticId.test(active.channelId) || !syntheticId.test(active.threadId) || !syntheticId.test(active.protectedId)) return null
  if (activeCases.has(active.key)) return activeCases.get(active.key)
  const history = selected ? selected.history : active.key.split('-')[0]
  const capture = createK08EvidenceCapture({ model, tokenizer, tokenize, ids: active.ids, fixture })
  const current = { key: active.key, history, protectedId: active.protectedId, capture, turn: capture.start(history),
    channelId: active.channelId, threadId: active.threadId, runIds: new Set(), ordinals: new Set(),
    requests: 0, starts: 0, successes: 0, reviews: 0, otherCalls: 0, unclassified: 0,
    protectedSeen: false, failed: false, closed: false, forward: [] }
  activeCases.set(active.key, current)
  return current
}

subscribe('undici:request:create', ({ request }) => {
  if (String(request.origin) !== openai || request.path !== '/v1/chat/completions') return
  try {
    const active = activeCase()
    if (!active || active.closed) return
    const site = getK08CallSite()
    if (site?.channelId && site?.threadId && (site.channelId !== active.channelId || site.threadId !== active.threadId)) return
    active.starts++
    if (site?.role === 'unknown' && site.channelId === active.channelId && site.threadId === active.threadId) {
      active.unclassified++
      return
    }
    if (site?.role === 'completion-review') {
      active.runIds.add(site.runId)
      active.reviews++
      return
    }
    if (site && site.role !== 'main' && site.role !== 'unknown') {
      active.runIds.add(site.runId)
      active.otherCalls++
      return
    }
    packets.set(request, { active, site, parts: [], bytes: 0 })
  } catch {
    // An unavailable observation is detected by the independent native receipts.
  }
})

subscribe('undici:request:bodyChunkSent', ({ request, chunk }) => {
  const packet = packets.get(request)
  if (!packet || !packet.parts) return
  packet.bytes += chunk.byteLength
  if (packet.bytes > maxWireBytes) packet.parts = null
  else packet.parts.push(Buffer.from(chunk))
})

subscribe('undici:request:bodySent', ({ request }) => {
  const packet = packets.get(request)
  if (!packet) return
  if (!packet.parts) {
    if (packet.site?.role === 'main') packet.active.unclassified++
    return
  }
  try {
    const wire = JSON.parse(Buffer.concat(packet.parts).toString('utf8'))
    const { active, site } = packet
    const matches = hasK08Query(wire, active.history, fixture)
    if (site?.role !== 'main' || !matches) {
      if (matches || site?.role === 'main') active.unclassified++
      return
    }
    active.requests++
    active.runIds.add(site.runId)
    active.ordinals.add(site.ordinal)
    active.protectedSeen ||= wire.messages.some(message => ['system', 'user', 'tool'].includes(message.role)
      && typeof message.content === 'string'
      && (message.content.includes(active.protectedId) || message.content.includes(fixture.protectedMarker)))
    const delivery = { ready: false, wire }
    active.forward.push(delivery)
    packet.delivery = delivery
  } catch {
    if (packet.site?.role === 'main') packet.active.unclassified++
    // Do not emit errors from a provider request or its body.
  } finally {
    packet.parts = null
  }
})

function settle(request, accepted) {
  const packet = packets.get(request)
  packets.delete(request)
  if (!packet?.delivery) return
  const { active, delivery } = packet
  delivery.ready = true
  delivery.accepted = accepted
  while (active.forward[0]?.ready) {
    const next = active.forward.shift()
    if (next.accepted) active.successes++
    else active.failed = true
    if (!active.failed && !active.protectedSeen) active.turn.observe(next.wire)
  }
}

subscribe('undici:request:headers', ({ request, response }) =>
  settle(request, response.statusCode >= 200 && response.statusCode < 300))
subscribe('undici:request:error', ({ request }) => settle(request, false))

setInterval(() => {
  const receipt = read('finish.json')
  if (!receipt) return
  let active
  try { active = activeCase() } catch { return }
  if (!active || active.closed || receipt.key !== active.key) return
  active.closed = true
  const scopeMatched = active.runIds.size === 1 && active.runIds.has(receipt.runId)
  const completed = receipt.completed === true && scopeMatched && active.unclassified === 0
    && active.requests === active.ordinals.size && !active.protectedSeen && !active.failed && !active.forward.length
  active.turn.finish({ ...receipt, completed })
  const { oracle, capture } = active.capture.result()
  writeFileSync(join(root, `observation-${active.key}.json`), JSON.stringify({
    oracle, turn: capture.turns.find(turn => turn.history === active.history),
    wire: { eligibleRequests: active.requests, successfulRequests: active.successes, chatStarts: active.starts,
      structuralMainCalls: active.ordinals.size, completionReviews: active.reviews, otherCalls: active.otherCalls,
      scopeMatched, unclassifiedRequests: active.unclassified,
      protectedSeen: active.protectedSeen, handoffFailed: active.failed, pending: active.forward.length },
  }) + '\n', { flag: 'wx' })
}, 300).unref()
