import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { WsEventNameSchema } from '@nessie/schemas'

import {
  applyDelta,
  canonicalJsonHash,
  canonicalJsonStringify,
  diffJson,
  formatDeltaEtag,
  parseDeltaEtagHash,
} from '../src/lib/native-delta/codec.js'
import {
  isCacheablePostRoute,
  isNativeDeltaEligible,
  isTableQueryRoute,
  normalizeRequestUrl,
} from '../src/lib/native-delta/policy.js'

type CanonicalVector = {
  name: string
  value: unknown
  canonical: string
  sha256: string
}

type DeltaVector = {
  name: string
  base: unknown
  patch: unknown
  target: unknown
  baseHash: string
  targetHash: string
}

type GoldenFixture = {
  version: number
  canonical: CanonicalVector[]
  deltas: DeltaVector[]
}

const fixturePath = resolve(import.meta.dirname, '../../mobile/test/fixtures/native-delta-vectors.json')
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as GoldenFixture

test('shared golden vectors match canonical JSON and SHA-256 byte-for-byte', () => {
  assert.ok(fixture.canonical.length >= 5)
  for (const vector of fixture.canonical) {
    assert.equal(canonicalJsonStringify(vector.value), vector.canonical, `canonical mismatch: ${vector.name}`)
    assert.equal(canonicalJsonHash(vector.value), vector.sha256, `sha256 mismatch: ${vector.name}`)
  }
})

test('shared golden vectors round-trip diffJson and applyDelta cleanly', () => {
  assert.ok(fixture.deltas.length >= 8)
  for (const vector of fixture.deltas) {
    const patch = diffJson(vector.base, vector.target)
    assert.deepEqual(patch, vector.patch, `patch mismatch: ${vector.name}`)
    const applied = applyDelta(vector.base, vector.patch)
    assert.deepEqual(applied, vector.target, `applied mismatch: ${vector.name}`)
    assert.equal(canonicalJsonHash(applied), vector.targetHash, `targetHash mismatch: ${vector.name}`)
  }
})

test('codec handles linkId/value keyed arrays, __proto__ safety, and lone surrogates', () => {
  // Repeated target recordId with unique linkId patches element-wise via linkId
  const relBase = {
    rows: [
      { linkId: 'l1', recordId: 'r1', role: 'primary' },
      { linkId: 'l2', recordId: 'r1', role: 'historical' },
    ],
  }
  const relNext = {
    rows: [
      { linkId: 'l1', recordId: 'r1', role: 'primary' },
      { linkId: 'l2', recordId: 'r1', role: 'archived' },
    ],
  }
  const relPatch = diffJson(relBase, relNext) as { s?: { rows?: { $d?: string; k?: string } } }
  assert.equal(relPatch.s?.rows?.$d, 'a')
  assert.equal(relPatch.s?.rows?.k, 'linkId')
  assert.deepEqual(applyDelta(relBase, relPatch), relNext)

  // Schema options keyed by value patch element-wise
  const optBase = { options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }
  const optNext = { options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'B' }] }
  const optPatch = diffJson(optBase, optNext) as { s?: { options?: { $d?: string; k?: string } } }
  assert.equal(optPatch.s?.options?.$d, 'a')
  assert.equal(optPatch.s?.options?.k, 'value')
  assert.deepEqual(applyDelta(optBase, optPatch), optNext)

  // __proto__ key does not pollute or drop
  const protoBase = JSON.parse('{"a":1}') as Record<string, unknown>
  const protoNext = JSON.parse('{"a":1,"__proto__":{"polluted":true}}') as Record<string, unknown>
  const protoPatch = diffJson(protoBase, protoNext)
  const protoMerged = applyDelta(protoBase, protoPatch)
  assert.equal(canonicalJsonHash(protoMerged), canonicalJsonHash(protoNext))
  assert.equal(({} as Record<string, unknown>).polluted, undefined)

  // Lone surrogate normalizes to U+FFFD cleanly
  const lone = `hi\uD83Dbye`
  assert.equal(canonicalJsonStringify(lone), '"hi\uFFFDbye"')
})

test('ETag formatting and proxy-tolerant parsing handle weak tags and compression suffixes', () => {
  const hash = canonicalJsonHash({ ok: true })
  const etag = formatDeltaEtag(hash)
  assert.equal(etag, `W/"nd1-${hash}"`)
  assert.equal(parseDeltaEtagHash(etag), hash)
  assert.equal(parseDeltaEtagHash(`"nd1-${hash}"`), hash)
  assert.equal(parseDeltaEtagHash(`W/"nd1-${hash}-gzip"`), hash)
  assert.equal(parseDeltaEtagHash(`"nd1-${hash}-br"`), hash)
  assert.equal(parseDeltaEtagHash(`w/"nd1-${hash}-zstd"`), hash)
  assert.equal(parseDeltaEtagHash(`"nd1-${hash}-deflate"`), hash)
  assert.equal(parseDeltaEtagHash('"7"'), null)
  assert.equal(parseDeltaEtagHash('W/"nd1-nothex"'), null)
  assert.equal(parseDeltaEtagHash(undefined), null)
})

test('applyDelta rejects malformed patches cleanly and preserves literal $d payloads', () => {
  assert.throws(() => applyDelta({ a: 1 }, { $d: 'unknown' }))
  assert.throws(() => applyDelta(['not-an-object'], { $d: 'o', s: { a: 2 } }))
  assert.throws(() => applyDelta({ not: 'array' }, { $d: 'a', k: 'id', a: [] }))
  const literal = { $d: 'user-payload', count: 3 }
  const scalarPatch = diffJson('previous-scalar', literal)
  assert.deepEqual(scalarPatch, { $d: 'v', v: literal })
  assert.deepEqual(applyDelta('previous-scalar', scalarPatch), literal)
  const objPatch = diffJson({ old: 1 }, literal)
  assert.deepEqual(applyDelta({ old: 1 }, objPatch), literal)
})

test('native delta policy allows real non-admin routes and blocks admin, finance, mail, alerts list, and secret routes', () => {
  const allowed: Array<[string, string]> = [
    ['GET', '/api/v1/messaging/channels'],
    ['GET', '/api/v1/messaging/threads/00000000-0000-4000-8000-000000000001/messages?limit=40'],
    ['GET', '/api/v1/messaging/channels/inbox/unread'],
    ['GET', '/api/v1/messaging/channels/inbox/threads'],
    ['GET', '/api/v1/messaging/favorites'],
    ['GET', '/api/v1/messaging/alerts/summary'],
    ['GET', '/api/v1/agents'],
    ['GET', '/api/v1/tasks/projects'],
    ['GET', '/api/v1/tasks/projects/00000000-0000-4000-8000-000000000001/boards'],
    ['GET', '/api/v1/tasks/projects/00000000-0000-4000-8000-000000000001/boards/00000000-0000-4000-8000-000000000002/tasks'],
    ['GET', '/api/v1/tasks/00000000-0000-4000-8000-000000000001'],
    ['GET', '/api/v1/knowledge/spaces'],
    ['GET', '/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001'],
    ['GET', '/api/v1/knowledge/messages/00000000-0000-4000-8000-000000000001/attachments'],
    ['POST', '/api/v1/knowledge/search'],
    ['POST', '/api/v1/tables/00000000-0000-4000-8000-000000000001/query'],
    ['GET', '/api/v1/integrations/dashboards'],
    ['GET', '/api/v1/comms/conversations'],
    ['GET', '/api/v1/comms/conversations/00000000-0000-4000-8000-000000000001'],
    ['GET', '/api/v1/comms/conversations/00000000-0000-4000-8000-000000000001/messages?before=2026-01-01T00:00:00Z'],
    ['GET', '/api/v1/comms/contacts'],
    ['GET', '/api/v1/comms/contact-lists'],
    ['GET', '/api/v1/comms/outbox/items'],
    ['GET', '/api/v1/comms/calendar/team-week?week=2026-12-21'],
    ['GET', '/api/v1/executors/dev/work'],
    ['GET', '/api/v1/executors/dev/machines'],
  ]
  for (const [method, url] of allowed) {
    assert.equal(isNativeDeltaEligible(method, url), true, `expected allowed: ${method} ${url}`)
  }

  const denied: Array<[string, string]> = [
    // Admin / operator / billing / ops / supervision
    ['GET', '/api/v1/admin/overview'],
    ['GET', '/api/v1/billing/summary'],
    ['GET', '/api/v1/billing-platform/admin/overview'],
    ['GET', '/api/v1/billing-platform/storage/quotas'],
    ['GET', '/api/v1/billing-platform/news/internal-release-notes'],
    ['GET', '/api/v1/ops/health'],
    ['GET', '/api/v1/platform/config'],
    ['GET', '/api/v1/audit-log'],
    ['GET', '/api/v1/ledger/usage'],
    ['GET', '/api/v1/usage/summary'],
    ['GET', '/api/v1/safeguarding/reviews'],
    ['GET', '/api/v1/supervision/pending'],
    ['GET', '/api/v1/identity/supervision/guidance'],
    ['GET', '/api/v1/identity/channels/00000000-0000-4000-8000-000000000001/supervision'],
    ['GET', '/api/v1/integrations/admin/health'],
    ['GET', '/api/v1/integrations/mcp/instances/00000000-0000-4000-8000-000000000001/credentials'],
    ['GET', '/api/v1/comms/sms-administration/accounts'],
    // Finance (strictly excluded — 30s hard lease) + percent-encoding bypass attempt
    ['GET', '/api/v1/finance/terms/status'],
    ['GET', '/api/v1/%66inance/terms/status'],
    ['GET', '/api/v1/finance/cash/receipts/00000000-0000-4000-8000-000000000001'],
    // Auth, health, binary, streams, live invitation alerts
    ['GET', '/api/auth/session'],
    ['GET', '/api/health'],
    ['GET', '/api/attachments/file'],
    ['GET', '/api/v1/messaging/alerts'],
    ['GET', '/api/v1/messaging/events/stream'],
    ['GET', '/api/v1/messaging/activity'],
    ['GET', '/api/v1/identity/users/00000000-0000-4000-8000-000000000001/avatar'],
    ['GET', '/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001/export'],
    ['GET', '/api/v1/knowledge/attachments/00000000-0000-4000-8000-000000000001/download'],
    // Connected Mail, agent email approvals, agent mailbox, CRM continuations, shared boards
    ['GET', '/api/v1/comms/mail/accounts'],
    ['GET', '/api/v1/comms/mail/accounts/mailbox/00000000-0000-4000-8000-000000000001/threads'],
    ['GET', '/api/v1/comms/google/transfers'],
    ['GET', '/api/v1/comms/agent-email/approvals/00000000-0000-4000-8000-000000000001/draft'],
    ['GET', '/api/v1/comms/agent-email/approvals/00000000-0000-4000-8000-000000000001/subscriber-email'],
    ['GET', '/api/v1/comms/agents/00000000-0000-4000-8000-000000000001/mailbox/messages'],
    ['GET', '/api/v1/comms/crm/objects/1/records/2/relations/pending'],
    ['GET', '/api/v1/tasks/shared-boards/00000000-0000-4000-8000-000000000001'],
    ['GET', '/api/v1/gmail/accounts'],
    ['GET', '/api/v1/integrations/deeptest/runs'],
    // Secret / capability-token / Dev secret routes
    ['GET', '/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001/public-link'],
    ['GET', '/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001/live-draft'],
    ['GET', '/api/v1/workflows/secrets'],
    ['GET', '/api/v1/workflows/approvals/00000000-0000-4000-8000-000000000001'],
    ['GET', '/api/v1/mcp/agent-access/tokens'],
    ['GET', '/api/v1/executors/browser-sessions/00000000-0000-4000-8000-000000000001/screenshot'],
    ['GET', '/api/v1/comms/approvals/00000000-0000-4000-8000-000000000001/draft'],
    ['GET', '/api/v1/executors/00000000-0000-4000-8000-000000000001/coding-sessions'],
    ['GET', '/api/v1/executors/00000000-0000-4000-8000-000000000001/t3-sessions'],
    ['GET', '/api/v1/executors/dev/machines/t3-sessions'],
    ['GET', '/api/v1/executors/dev/machines/t3-connect'],
    ['GET', '/api/v1/executors/t3/execution/status'],
    ['GET', '/api/v1/executors/executor-sessions'],
    ['GET', '/api/v1/executors/dev/work/00000000-0000-4000-8000-000000000001'],
    ['GET', '/api/v1/executors/dev/work/00000000-0000-4000-8000-000000000001/log'],
    ['GET', '/api/v1/dev/builds'],
    ['GET', '/api/v1/t3/environments'],
    // Search and already-incremental queries
    ['GET', '/api/v1/messaging/search?q=hello'],
    ['GET', '/api/v1/messaging/messages/search?q=hello'],
    ['GET', '/api/v1/messaging/messages/search/page'],
    ['GET', '/api/v1/messaging/channels/c1/messages/search?q=hello'],
    ['GET', '/api/v1/messaging/threads/00000000-0000-4000-8000-000000000001/messages?updatedSince=2026-12-23T00:00:00Z'],
    ['GET', '/api/v1/comms/conversations/00000000-0000-4000-8000-000000000001/messages?afterSeq=5'],
    // Non-query POST writes
    ['POST', '/api/v1/tasks'],
    ['PATCH', '/api/v1/tasks/00000000-0000-4000-8000-000000000001'],
  ]
  for (const [method, url] of denied) {
    assert.equal(isNativeDeltaEligible(method, url), false, `expected denied: ${method} ${url}`)
  }

  assert.equal(isTableQueryRoute('POST', '/api/v1/tables/00000000-0000-4000-8000-000000000001/query'), true)
  assert.equal(isTableQueryRoute('GET', '/api/v1/tables/00000000-0000-4000-8000-000000000001/query'), false)
  assert.equal(isCacheablePostRoute('POST', '/api/v1/knowledge/search'), true)
  assert.equal(normalizeRequestUrl('/api/v1/tasks?b=2&a=1'), '/api/v1/tasks?a=1&b=2')
  assert.equal(normalizeRequestUrl('/api/v1/tasks?q=a?b&a=1'), '/api/v1/tasks?a=1&q=a%3Fb')
})

test('every WS event name subscribed by native iOS and Android live listeners exists in WsEventNameSchema', () => {
  const validEvents = new Set<string>([...WsEventNameSchema.options, 'realtime.gap'])
  const files = [
    resolve(import.meta.dirname, '../../mobile/modules/nessie-chat/ios/ClientsInboxLive.swift'),
    resolve(import.meta.dirname, '../../mobile/modules/nessie-chat/ios/ChannelsHomeStore.swift'),
    resolve(import.meta.dirname, '../../mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/inbox/InboxActivitySocket.kt'),
  ]
  const eventRegex = /"([a-z]+(?:\.[a-z_]+)+)"/g
  const nonEvents = new Set(['works.nessie.chat', 'nessie.channels.collapsed', 'nessie.channels.expandedInbox', 'nessie.channels.recent'])
  for (const file of files) {
    const content = readFileSync(file, 'utf8')
    for (const match of content.matchAll(eventRegex)) {
      const name = match[1]!
      if (nonEvents.has(name) || name.startsWith('nessie.') || name.startsWith('works.') || name.endsWith('.')) continue
      if (name.includes('updated') || name.includes('created') || name.includes('deleted') || name.includes('changed')
        || name.includes('read') || name.includes('reply') || name.includes('activity') || name.includes('gap')
        || name.includes('spawned') || name.includes('settled') || name.includes('new')) {
        assert.ok(validEvents.has(name), `Unknown WS event name "${name}" referenced in ${file}`)
      }
    }
  }
})
