import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { SMS_REVIEW_RECHECK_MS, sweepSmsApplicationReviews } from '../src/sms-application-review.js'
import type { SmsDomainDeps } from '../src/sms-domain.js'

const account = 'AC' + 'a'.repeat(32), regulation = 'RN' + 'c'.repeat(32)
const now = new Date('2026-10-12T12:00:00Z')
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
// Provider identifiers are hexadecimal, so the fixture ids are hex digits.
type Row = { id: string; status: string; bundleSid: string | null; cancelledAt: Date | null
  checkedAt: Date | null; revision: number; regulationSid: string; validUntil: Date | null; country: string }
const row = (id: string, values: Partial<Row>): Row => ({ id, status: 'reviewing', bundleSid: 'BU' + id.repeat(32),
  cancelledAt: null, checkedAt: null, revision: 1, regulationSid: regulation, validUntil: null, country: 'GB', ...values })

type Where = { status: { in: string[] }; bundleSid: { not: null }; cancelledAt: null
  OR: [{ checkedAt: null }, { checkedAt: { lt: Date } }] }
/** Enough of Prisma for the sweep: its selection evaluated over rows, and the sync's lock, read and update. */
const fake = (rows: Row[], failing = new Set<string>()) => {
  const bundles: string[] = []
  const alerts: { eventKey: string; userId: string; metadata: unknown }[] = []
  const matches = (item: Row, where: Where) => where.status.in.includes(item.status) && item.bundleSid !== null
    && item.cancelledAt === null && (item.checkedAt === null || item.checkedAt < where.OR[1].checkedAt.lt)
  const client = {
    smsApplication: {
      findMany: async ({ where, take }: { where: Where; take: number }) => rows.filter((item) => matches(item, where))
        .sort((left, right) => (left.checkedAt?.getTime() ?? -1) - (right.checkedAt?.getTime() ?? -1))
        .slice(0, take).map((item) => ({ id: item.id })),
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({ ...rows.find((item) => item.id === where.id)! }),
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> & { revision: unknown } }) => {
        const item = rows.find((entry) => entry.id === where.id)!
        Object.assign(item, { ...data, revision: item.revision + 1 })
        return { ...item }
      },
    },
    smsNumber: { findMany: async () => [] },
    smsOperation: { findFirst: async () => ({ actorUserId: 'submitter', organizationId: 'organisation' }) },
    userAlert: { createManyAndReturn: async ({ data }: { data: typeof alerts }) => {
      const created: Array<{ id: string }> = []
      for (const row of data) {
        if (alerts.some((alert) => alert.eventKey === row.eventKey)) continue
        alerts.push(row)
        created.push({ id: `alert-${alerts.length}` })
      }
      return created
    } },
    $executeRaw: async () => 1,
    $transaction: async <T>(run: (tx: unknown) => Promise<T>) => run(client),
  }
  const deps = { prisma: client as unknown as PrismaClient, now: () => now, provider: {
    config: { accountSid: account, apiKeySid: 'SK' + 'b'.repeat(32), apiKeySecret: 'test-only-key',
      webhookAuthToken: 'test-only-token' },
    fetchImpl: async (url: string) => {
      const sid = String(url).split('/').pop()!
      bundles.push(sid)
      if ([...failing].some((id) => sid === 'BU' + id.repeat(32))) return new Response('{}', { status: 500 })
      return Response.json({ sid, account_sid: account, regulation_sid: regulation, status: 'twilio-approved',
        valid_until: null })
    },
  } } as unknown as SmsDomainDeps
  return { deps, bundles, alerts }
}

test('the sweep checks applications under review, oldest check first, and skips cancelled and recent ones', async () => {
  const rows = [
    row('a', { checkedAt: minutesAgo(30) }),
    row('b', { checkedAt: null, status: 'pending' }),
    row('c', { checkedAt: minutesAgo(5) }),
    row('d', { checkedAt: minutesAgo(60), cancelledAt: minutesAgo(1) }),
    row('e', { checkedAt: minutesAgo(60), status: 'approved' }),
    row('f', { checkedAt: minutesAgo(60), bundleSid: null }),
    row('0', { checkedAt: minutesAgo(11), status: 'provisional' }),
  ]
  const { deps, bundles, alerts } = fake(rows)
  const result = await sweepSmsApplicationReviews(deps)
  assert.deepEqual(result, { due: 3, synced: 3 })
  assert.deepEqual(bundles, ['BU' + 'b'.repeat(32), 'BU' + 'a'.repeat(32), 'BU' + '0'.repeat(32)])
  assert.equal(rows.find((item) => item.id === 'a')?.status, 'approved')
  assert.equal(rows.find((item) => item.id === 'c')?.status, 'reviewing', 'Checked five minutes ago: not yet')
  assert.equal(rows.find((item) => item.id === 'd')?.status, 'reviewing', 'Cancelled: never followed again')
  assert.deepEqual(rows.find((item) => item.id === 'a')?.checkedAt, now)
  // Each approval the pass recorded tells the person who submitted it, once.
  assert.deepEqual(alerts.map((alert) => alert.eventKey).sort(), ['a', 'b', '0'].map((id) =>
    `sms-application-decision:${id}:approved`).sort())
  assert.ok(alerts.every((alert) => alert.userId === 'submitter'))
  await sweepSmsApplicationReviews(deps)
  assert.equal(alerts.length, 3, 'An application already decided is neither due again nor alerted twice')
})

test('ten minutes is the gate, a limit bounds a pass, and one failure does not stop the rest', async () => {
  const gate = [row('a', { checkedAt: new Date(now.getTime() - SMS_REVIEW_RECHECK_MS) }),
    row('b', { checkedAt: new Date(now.getTime() - SMS_REVIEW_RECHECK_MS - 1) })]
  const first = fake(gate)
  assert.deepEqual(await sweepSmsApplicationReviews(first.deps), { due: 1, synced: 1 })
  assert.deepEqual(first.bundles, ['BU' + 'b'.repeat(32)])
  const many = Array.from('abcdef', (id) => row(id, {}))
  const logged: string[] = []
  const failing = fake(many, new Set(['b']))
  const result = await sweepSmsApplicationReviews(failing.deps, { limit: 4, log: (message) => logged.push(message) })
  assert.deepEqual(result, { due: 4, synced: 3 })
  assert.equal(logged.length, 1)
  assert.match(logged[0]!, /application b could not be checked/)
})
