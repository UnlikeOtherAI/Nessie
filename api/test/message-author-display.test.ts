import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { parseThreadId, parseUserId } from '@nessie/schemas'
import { UoaRosterRejectedError } from '@nessie/team-admin'
import type { ThreadMessageRecord } from '../src/contracts/messaging.js'
import {
  MessageAuthorDisplayError, projectCommittedMessageAuthor, projectReadMessageAuthors,
  type MessageAuthorDisplayDeps,
} from '../src/services/message-author-display.js'

const organizationId = '10000000-0000-4000-8000-000000000001'
const viewerId = '10000000-0000-4000-8000-000000000002'
const authorId = '10000000-0000-4000-8000-000000000003'
const otherId = '10000000-0000-4000-8000-000000000004'
const threadId = '10000000-0000-4000-8000-000000000005'
const otherThreadId = '10000000-0000-4000-8000-000000000006'
const identity = { subject: 'original-viewer', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 4 }
const viewer = { organizationId, userId: viewerId, uoaIdentity: identity }
const message = (userId = authorId, inThread = threadId): ThreadMessageRecord => ({
  id: randomUUID(), threadId: parseThreadId(inThread),
  userId: parseUserId(userId), role: 'user', content: 'Durable product history',
  createdAt: '2026-01-01T00:00:00Z', reactions: [],
  author: { id: userId, displayName: 'Stale copied name', avatarUrl: 'https://old.example.test/photo' },
})
type UserReference = {
  id: string; uoaSub: string | null; displayName: string; avatarUrl: string | null; avatarAttachmentId: string | null
}
const users: UserReference[] = [
  { id: viewerId, uoaSub: identity.subject, displayName: 'Stale viewer', avatarUrl: null, avatarAttachmentId: null },
  { id: authorId, uoaSub: 'historical-author', displayName: 'Stale copied name',
    avatarUrl: 'https://old.example.test/photo', avatarAttachmentId: null },
  { id: otherId, uoaSub: 'other-author', displayName: 'Other stale copy', avatarUrl: null, avatarAttachmentId: null },
]
const fake = (externalOrgId: string | null = identity.organizationId, references = users) => ({
  thread: { findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
    where.id.in.map((id) => ({ id, channel: { organizationId, organization: { externalOrgId } } })) },
  user: { findMany: async ({ where, select }: { where: { id: { in: string[] } }; select: Record<string, boolean> }) => {
    if (externalOrgId !== null) assert.deepEqual(Object.keys(select).sort(), ['id', 'uoaSub'])
    return references.filter((user) => where.id.in.includes(user.id)).map((user) =>
      Object.fromEntries(Object.keys(select).map((key) => [key, user[key as keyof UserReference]])))
  } },
  productAccountLink: { findUnique: async () => { assert.fail('a newest account link cannot replace original proof') } },
}) as unknown as PrismaClient

test('canonical authors replace every stale field and deduplicate across original threads', async () => {
  const calls: string[] = []
  const records = [message(), message(authorId, otherThreadId), message(otherId)]
  const deps: MessageAuthorDisplayDeps = { readDisplay: async (input) => {
    assert.deepEqual(input.identity, identity)
    assert.equal(input.externalOrgId, identity.organizationId)
    calls.push(input.subject)
    return { id: input.subject, name: input.subject === 'historical-author' ? 'Current exact name' : null,
      deleted: false, avatar_image_url: 'https://uoa.example.test/private-image' }
  } }
  const result = await projectReadMessageAuthors(fake(), records, viewer, deps)
  assert.deepEqual(calls.sort(), ['historical-author', 'other-author'])
  assert.equal(result[0]?.author?.displayName, 'Current exact name')
  assert.equal(result[2]?.author?.displayName, null)
  assert.equal(result[2]?.author?.avatarAvailable, true, 'a null name does not imply an unavailable image')
  assert.equal(result[0]?.author?.avatarUrl, null)
  assert.equal(result[0]?.author?.avatarAttachmentId, null)
  assert.deepEqual(result.map((row) => [row.id, row.userId, row.threadId, row.content, row.createdAt]),
    records.map((row) => [row.id, row.userId, row.threadId, row.content, row.createdAt]))
  assert.equal(records[0]?.author?.displayName, 'Stale copied name', 'projection cannot mutate a stored/input record')
})

test('unknown, missing-reference and retired authors retain IDs without mirrored presentation', async () => {
  const legacy = '10000000-0000-4000-8000-000000000007'
  const missing = '10000000-0000-4000-8000-000000000008'
  const references = [...users, { ...users[1]!, id: legacy, uoaSub: null }]
  const result = await projectReadMessageAuthors(fake(identity.organizationId, references),
    [message(), message(otherId), message(legacy), message(missing)], viewer, { readDisplay: async (input) => {
      if (input.subject === 'historical-author') throw new UoaRosterRejectedError('generic missing target', 404)
      assert.equal(input.subject, 'other-author')
      return { id: input.subject, name: 'Deleted user', deleted: true }
    } })
  assert.deepEqual(result.map((row) => [row.author?.id, row.author?.displayName, row.author?.avatarAvailable]), [
    [authorId, null, false], [otherId, 'Deleted user', false], [legacy, null, false], [missing, null, false],
  ])
  const former = await projectReadMessageAuthors(fake(), [message()], viewer, {
    readDisplay: async (input) => ({ id: input.subject, name: 'Former member', deleted: false }),
  })
  assert.equal(former[0]?.author?.displayName, 'Former member')
  assert.equal(former[0]?.author?.avatarAvailable, false)
})

test('human proof must match the original record org and viewer stable subject before any profile read', async () => {
  const readDisplay: NonNullable<MessageAuthorDisplayDeps['readDisplay']> = async () => {
    assert.fail('a missing, foreign or substituted original viewer cannot disclose a profile')
  }
  const badViewers = [{ ...viewer, uoaIdentity: undefined },
    { ...viewer, organizationId: 'another-local-org' },
    { ...viewer, uoaIdentity: { ...identity, organizationId: 'another-uoa-org' } },
    { ...viewer, uoaIdentity: { ...identity, subject: 'borrowed-operator' } },
    { ...viewer, uoaIdentity: { ...identity, tokenVersion: null } }, { ...viewer, userId: otherId }]
  for (const bad of badViewers) {
    await assert.rejects(projectReadMessageAuthors(fake(), [message()], bad, { readDisplay }),
      (error) => error instanceof MessageAuthorDisplayError && error.statusCode === 403)
  }
  const autonomous = await projectReadMessageAuthors(fake(), [message()], {}, { readDisplay })
  assert.equal(autonomous[0]?.author?.id, authorId)
  assert.equal(autonomous[0]?.author?.displayName, null)
  const original = fake()
  const mixed = { ...original, thread: { findMany: async () => [
    { id: threadId, channel: { organizationId, organization: { externalOrgId: identity.organizationId } } },
    { id: otherThreadId, channel: { organizationId: 'foreign-original-org',
      organization: { externalOrgId: 'foreign-original-uoa-org' } } },
  ] } } as unknown as PrismaClient
  await assert.rejects(projectReadMessageAuthors(mixed, [message(), message(authorId, otherThreadId)], viewer,
    { readDisplay }), (error) => error instanceof MessageAuthorDisplayError && error.statusCode === 403)
})

test('viewer refusal and outage never become neutral success or a partial author page', async () => {
  for (const [failure, status] of [[new UoaRosterRejectedError('sensitive actor refusal', 403), 403],
    [new UoaRosterRejectedError('expired assertion', 401), 403], [new Error('sensitive upstream outage'), 503]] as const) {
    await assert.rejects(projectReadMessageAuthors(fake(), [message(), message(otherId)], viewer, {
      readDisplay: async (input) => {
        if (input.subject === 'historical-author') throw new UoaRosterRejectedError('missing target', 404)
        throw failure
      },
    }), (error) => error instanceof MessageAuthorDisplayError && error.statusCode === status
      && !error.message.includes('sensitive'))
  }
  const recovered = await projectReadMessageAuthors(fake(), [message()], viewer, {
    readDisplay: async (input) => ({ id: input.subject, name: 'Recovered name', deleted: false }),
  })
  assert.equal(recovered[0]?.author?.displayName, 'Recovered name')
  await assert.rejects(projectReadMessageAuthors(fake(), [message()], viewer, {
    readDisplay: async () => ({ id: 'different-subject', name: 'Wrong person', deleted: false }),
  }), MessageAuthorDisplayError)
})

test('committed UOA acknowledgements never read profiles while local no-IdP names and images remain local', async () => {
  const committed = await projectCommittedMessageAuthor(fake(), message(), viewer)
  assert.deepEqual(committed.author, { id: authorId, displayName: null, avatarAvailable: false,
    avatarUrl: null, avatarAttachmentId: null })
  const locals = users.map((user) => ({ ...user, uoaSub: null, displayName: 'Local member' }))
  const local = await projectCommittedMessageAuthor(fake(null, locals), message(), { organizationId })
  assert.equal(local.author?.displayName, 'Local member')
  assert.equal(local.author?.avatarUrl, 'https://old.example.test/photo')
  assert.equal(local.author?.avatarAvailable, undefined)
  const localRead = await projectReadMessageAuthors(fake(null, locals), [message()], {}, {
    readDisplay: async () => { assert.fail('a no-IdP local profile must not contact UOA') },
  })
  assert.deepEqual(localRead[0]?.author, local.author)
  const foreignProfile = await projectReadMessageAuthors(fake(null), [message()])
  assert.equal(foreignProfile[0]?.author?.displayName, null, 'a UOA principal is never reclassified as a local profile')
})

test('author requests stay bounded to four concurrent calls without persisting a profile cache', async () => {
  const references = Array.from({ length: 7 }, (_, index) => ({ ...users[1]!,
    id: `30000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, uoaSub: `author-${index}` }))
  let active = 0
  let maximum = 0
  let calls = 0
  const records = references.map((user) => message(user.id))
  await projectReadMessageAuthors(fake(identity.organizationId, [...users, ...references]), records, viewer, {
    readDisplay: async (input) => {
      calls += 1
      active += 1
      maximum = Math.max(maximum, active)
      await nextTurn()
      active -= 1
      return { id: input.subject, name: null, deleted: false }
    },
  })
  assert.equal(calls, 7)
  assert.ok(maximum <= 4)
  assert.equal(active, 0)
})

test('optional post-commit display failure preserves the committed outcome without masking foreign scope', async () => {
  const original = fake()
  const unavailable = { ...original, thread: {
    findMany: async () => { throw new Error('sensitive read failure') },
  } } as unknown as PrismaClient
  const record = message()
  const warn = console.warn
  const notices: unknown[][] = []
  console.warn = (...args: unknown[]) => { notices.push(args) }
  try {
    const committed = await projectCommittedMessageAuthor(unavailable, record, viewer)
    assert.equal(committed.id, record.id)
    assert.equal(committed.content, record.content)
    assert.equal(committed.author?.id, authorId)
    assert.equal(committed.author?.displayName, null)
    assert.equal(JSON.stringify(notices).includes('sensitive'), false)
    await assert.rejects(projectReadMessageAuthors(unavailable, [record], viewer))
    await assert.rejects(projectCommittedMessageAuthor(original, record, { organizationId: 'foreign-org' }),
      (error) => error instanceof MessageAuthorDisplayError && error.statusCode === 403)
  } finally { console.warn = warn }
})
