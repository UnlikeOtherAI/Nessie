import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FinanceNativeReadDocumentsSchema, FinanceNativeReadSnapshotSchema, FinanceNativeReadEventsSchema,
  FinanceNativeReadScheduleSchema, createFinanceNativeReadService } from '../src/services/finance-native-read/index.js'
import { decodeReadCursor, encodeReadCursor, checkReadCursor, readIdentity,
  type FinanceNativeReadPoint } from '../src/services/finance-native-read/boundary.js'
import { boundedHistory, storedMoney } from '../src/services/finance-native-read/settlements.js'

const id = '00000000-0000-4000-8000-000000000001'
const point: FinanceNativeReadPoint = { ledgerId: id, organizationId: id, teamId: id, throughSequence: '1',
  knownThrough: '2026-01-05T00:00:00.000Z', effectiveThrough: '2026-01-05T00:00:00.000Z' }
test('strict read boundaries reject noncanonical time, bigint overflow, hidden scopes and unbounded pages', () => {
  for (const value of [{ ledgerId: id, throughSequence: '9223372036854775808' },
    { ledgerId: id, throughSequence: '01' }, { ledgerId: id, knownThrough: '2026-01-05T00:00:00Z' },
    { ledgerId: id, effectiveThrough: '2026-02-30T00:00:00.000Z' },
    { ledgerId: id, knownThrough: '2026-01-05T01:00:00.000+01:00' }, { ledgerId: id, projectId: id }])
    assert.equal(FinanceNativeReadSnapshotSchema.safeParse(value).success, false)
  for (const limit of [0, 101, -1, 1.5, '1', Infinity]) assert.equal(FinanceNativeReadDocumentsSchema.safeParse({
    snapshot: { ledgerId: id }, kind: 'invoice', limit }).success, false)
  for (const extra of [{ actor: {} }, { authority: 'trusted' }, { provider: 'xero' }, { afterId: id }])
    assert.equal(FinanceNativeReadDocumentsSchema.safeParse({ snapshot: { ledgerId: id }, kind: 'invoice', ...extra })
      .success, false)
  assert.equal(FinanceNativeReadDocumentsSchema.safeParse({ snapshot: { ledgerId: id } }).success, false)
  assert.equal(FinanceNativeReadEventsSchema.safeParse({ snapshot: { ledgerId: id }, limit: 100 }).success, true)
  assert.equal(FinanceNativeReadSnapshotSchema.safeParse({ ledgerId: id, throughSequence: '0' }).success, true)
})
test('bounded cursors bind exact scope, source, filters, order and page size without granting authority', () => {
  const identity = readIdentity({ point, kind: 'invoice', limit: 1, filter: null, order: 'document_id_ascending' })
  const cursor = decodeReadCursor(encodeReadCursor(point, identity, id))
  assert.ok(cursor)
  checkReadCursor(cursor, point, identity, 'document')
  assert.equal(readIdentity({ b: 1, a: 2 }), readIdentity({ a: 2, b: 1 }))
  assert.throws(() => checkReadCursor(cursor, { ...point, throughSequence: '0' }, identity, 'document'),
    { code: 'invalid_cursor' })
  assert.throws(() => checkReadCursor(cursor, point, readIdentity({ identity, limit: 2 }), 'document'),
    { code: 'invalid_cursor' })
  for (const value of ['', 'a'.repeat(4097), '***', Buffer.from('{}').toString('base64url'),
    encodeReadCursor(point, identity, id) + '=']) assert.throws(() => decodeReadCursor(value), { code: 'invalid_cursor' })
  const wrongAfter = decodeReadCursor(encodeReadCursor(point, identity, '2'))
  assert.throws(() => checkReadCursor(wrongAfter, point, identity, 'event'), { code: 'invalid_cursor' })
})
test('stored decimal padding is removed exactly; unsupported currency precision is never rounded', () => {
  assert.deepEqual(storedMoney('GBP', '123456789012345678.120'), { currency: 'GBP', amount: '123456789012345678.12' })
  assert.deepEqual(storedMoney('GBP', '0.000'), { currency: 'GBP', amount: '0.00' })
  assert.deepEqual(storedMoney('JPY', '12.000'), { currency: 'JPY', amount: '12' })
  for (const [currency, amount] of [['GBP', '1.001'], ['JPY', '1.100'], ['XXX', '1.000'], ['GBP', '-0.100'],
    ['GBP', '1e3'], ['GBP', '1.0001'], ['GBP', '01.000']])
    assert.throws(() => storedMoney(currency!, amount!), { code: 'invalid_history' })
  assert.equal(boundedHistory(Array.from({ length: 10000 }, () => 1)).length, 10000)
  assert.throws(() => boundedHistory(Array.from({ length: 10001 }, () => 1)), { code: 'limit_exceeded' })
})
test('schedule adapter refuses learned payloads and requires explicit reviewed-association filtering', () => {
  const input = { snapshot: { ledgerId: id }, scheduleAsOfInstant: point.knownThrough,
    calendar: { timeZone: 'UTC', tzdbVersion: 'fixture', ruleVersion: 'iso8601-calendar-v1' },
    buckets: [{ id: 'one', start: '2026-01-05', end: '2026-01-06' }] }
  assert.equal(FinanceNativeReadScheduleSchema.safeParse(input).success, true)
  for (const extra of [{ learnedCollectionDate: '2026-01-06' }, { scenario: {} }, { target: 'cash_amount_prediction' }])
    assert.equal(FinanceNativeReadScheduleSchema.safeParse({ ...input, ...extra }).success, false)
  const client = { organizationId: id, teamId: id, provider: 'deepcrm', authorityBindingId: id,
    nativeObjectId: 'business', nativeRecordId: 'client' }
  assert.equal(FinanceNativeReadScheduleSchema.safeParse({ ...input, filter: { basis: 'economic_debtor', client } })
    .success, false)
})
test('serialized human and fabricated service actors cannot use the real reader before original admission', async () => {
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: 'human', roles: ['owner'] },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'reader-boundary' } })
  const noIo = new Proxy({}, { get: () => { throw new Error('Original authority must precede database work') } }) as PrismaClient
  const service = createFinanceNativeReadService(noIo)
  for (const current of [actor, JSON.parse(JSON.stringify(actor))])
    await assert.rejects(service.getDocument(current, { snapshot: { ledgerId: id }, kind: 'invoice', documentId: id }),
      { reason: 'authority_denied' })
  await assert.rejects(service.getDocument({ ...actor, actor: { actorType: 'service', actorId: 'fabricated' } },
    { snapshot: { ledgerId: id }, kind: 'invoice', documentId: id }), { reason: 'disclosure_unrepresentable' })
})
