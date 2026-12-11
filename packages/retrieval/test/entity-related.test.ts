import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  defineLinkType,
  ENTITY_RELATED_LIMIT_DEFAULT,
  OBJECT_KINDS,
  type EntityCard,
  type EntityLinkType,
  type ObjectKind,
} from '@nessie/schemas'

import {
  relatedEntities,
  RelatedEntityCursorError,
  RelatedEntityNotFoundError,
  RelatedGroupError,
  type AnyRelatedGroupReader,
  type AnyRelatedSeedReader,
  type RelatedContinuation,
  type RelatedDirection,
  type RelatedGroupRequest,
} from '../src/index.js'

const viewer = { organizationId: 'org-a', teamId: 'team-a', userId: 'ada' }

const cardOf = <K extends ObjectKind>(kind: K, id: string): EntityCard<K> => ({
  ref: { kind, id }, title: id, context: null, state: null, updatedAt: null, destination: `/${kind}/${id}`, visual: null,
})

const TICKET_DOCUMENTS = defineLinkType({
  id: 'ticket.documents', labelKey: 'links.ticket.documents', source: 'join', from: 'ticket', to: 'document',
  inverse: { id: 'document.tickets', labelKey: 'links.document.tickets' },
})
const DOCUMENT_LINKS = defineLinkType({
  id: 'document.links', labelKey: 'links.document.links', source: 'join', from: 'document', to: 'document',
  inverse: { id: 'document.backlinks', labelKey: 'links.document.backlinks' },
})
const MESSAGE_PRESENTS = defineLinkType({
  id: 'message.presents', labelKey: 'links.message.presents', source: 'content', from: 'message', to: 'ticket',
  inverse: { id: 'ticket.presented_in', labelKey: 'links.ticket.presented_in' },
})

/** A reader over a fixed admitted list, recording every call. */
const listed = (
  link: EntityLinkType, direction: RelatedDirection, ids: string[], calls: RelatedGroupRequest[] = [],
): AnyRelatedGroupReader => ({
  link,
  direction,
  read: async (request) => {
    calls.push(request)
    const after = request.after === null ? -1 : Number(request.after)
    return ids.filter((_id, index) => index > after)
      .slice(0, request.take)
      .map((id, index) => ({ card: cardOf(link.from, id), position: String(after + index + 1) }))
  },
})

const seed = (
  kind: ObjectKind, admitted: boolean | Promise<boolean> = true, calls: string[] = [],
): AnyRelatedSeedReader => ({
  kind,
  admits: async (_viewer, ref) => {
    calls.push(ref.id)
    return admitted
  },
})

/** A codec that keeps payloads in memory, as the route's sealed one does in effect. */
const memoryCodec = () => {
  const store = new Map<string, RelatedContinuation>()
  return {
    seal: (payload: unknown) => {
      const token = `c${store.size}`
      store.set(token, payload as RelatedContinuation)
      return token
    },
    open: (token: string) => {
      const payload = store.get(token)
      if (!payload) throw new Error('does not open')
      return payload
    },
  }
}

test('a seed its owner does not admit answers as missing and no group is read', async () => {
  const calls: RelatedGroupRequest[] = []
  const readers = [listed(TICKET_DOCUMENTS, 'inverse', ['t1'], calls)]
  for (const admitted of [false, Promise.resolve(false)]) {
    await assert.rejects(relatedEntities({
      viewer, seed: { kind: 'document', id: 'hidden-page' }, seeds: [seed('document', admitted)],
      readers, continuation: memoryCodec(),
    }), RelatedEntityNotFoundError)
  }
  // A kind nobody admits is the same answer.
  await assert.rejects(relatedEntities({
    viewer, seed: { kind: 'document', id: 'any-page' }, seeds: [seed('ticket')], readers, continuation: memoryCodec(),
  }), RelatedEntityNotFoundError)
  assert.equal(calls.length, 0, 'no reader runs for a seed that was not admitted')
})

test('one call per requested group, the page size plus one, more only from an extra admitted row, no counts', async () => {
  const over: RelatedGroupRequest[] = []
  const exact: RelatedGroupRequest[] = []
  const limit = 3
  const result = await relatedEntities({
    viewer, seed: { kind: 'ticket', id: 'ticket-1' }, limit,
    seeds: [seed('ticket')],
    links: ['ticket.documents', 'ticket.presented_in'],
    readers: [
      listed(TICKET_DOCUMENTS, 'forward', ['d1', 'd2', 'd3', 'd4', 'd5'], over),
      listed(MESSAGE_PRESENTS, 'inverse', ['m1', 'm2', 'm3'], exact),
    ],
    continuation: memoryCodec(),
  })
  assert.deepEqual(over.map((call) => [call.take, call.after, call.seed]), [[limit + 1, null, { kind: 'ticket', id: 'ticket-1' }]])
  assert.deepEqual(exact.map((call) => call.take), [limit + 1])
  const [documents, presented] = result.groups
  if (documents.state !== 'found' || presented.state !== 'found') return assert.fail('both groups have rows')
  // The page is the first admitted rows unfiltered and in the reader's order; the fourth only says "more".
  assert.deepEqual(documents.cards.map((card) => card.ref.id), ['d1', 'd2', 'd3'])
  assert.equal(documents.more, true)
  assert.equal(documents.labelKey, 'links.ticket.documents')
  assert.ok(documents.next, 'a further admitted row hands out a continuation')
  assert.deepEqual(presented.cards.map((card) => card.ref.id), ['m1', 'm2', 'm3'])
  assert.equal(presented.more, false, 'exactly a page has no more')
  assert.equal(presented.next, null)
  assert.equal(presented.labelKey, 'links.ticket.presented_in')

  const none: RelatedGroupRequest[] = []
  const empty = await relatedEntities({
    viewer, seed: { kind: 'document', id: 'page-1' }, seeds: [seed('document')],
    readers: [listed(TICKET_DOCUMENTS, 'inverse', [], none)], continuation: memoryCodec(),
  })
  assert.deepEqual(empty.groups, [{ group: 'document.tickets', state: 'empty', labelKey: 'links.document.tickets' }])
  assert.equal(none.length, 1, 'an empty group was still read once')
  for (const forbidden of ['total', 'count', 'hidden']) {
    assert.equal(JSON.stringify(result).includes(`"${forbidden}"`), false, `no ${forbidden} anywhere`)
  }
})

test('the default is every group offered from the seed kind, each read from the end it leaves', async () => {
  const calls: { link: string; direction: string; seed: ObjectKind }[] = []
  const record = (link: EntityLinkType, direction: RelatedDirection): AnyRelatedGroupReader => ({
    link, direction,
    read: async (request) => {
      calls.push({ link: link.id, direction, seed: request.seed.kind })
      return []
    },
  })
  // A document ends three links: the inverse of a ticket's documents and both ends of a document's own links.
  const document = await relatedEntities({
    viewer, seed: { kind: 'document', id: 'page-1' }, seeds: [seed('document')],
    readers: [
      record(TICKET_DOCUMENTS, 'forward'), record(TICKET_DOCUMENTS, 'inverse'),
      record(DOCUMENT_LINKS, 'forward'), record(DOCUMENT_LINKS, 'inverse'),
      record(MESSAGE_PRESENTS, 'inverse'),
    ],
    continuation: memoryCodec(),
  })
  assert.deepEqual(document.groups.map((group) => group.group), ['document.tickets', 'document.links', 'document.backlinks'])
  assert.deepEqual(calls.map((call) => call.seed), ['document', 'document', 'document'])
  calls.length = 0
  const ticket = await relatedEntities({
    viewer, seed: { kind: 'ticket', id: 'ticket-1' }, seeds: [seed('ticket')],
    readers: [record(TICKET_DOCUMENTS, 'forward'), record(TICKET_DOCUMENTS, 'inverse'), record(MESSAGE_PRESENTS, 'inverse')],
    continuation: memoryCodec(),
  })
  assert.deepEqual(ticket.groups.map((group) => group.group), ['ticket.documents', 'ticket.presented_in'])
  assert.equal(ticket.groups[1].state === 'empty' && ticket.groups[1].labelKey, 'links.ticket.presented_in')
})

test('a group this surface does not offer from the seed kind is refused before any group is read', async () => {
  const calls: RelatedGroupRequest[] = []
  const run = (links: string[]) => relatedEntities({
    viewer, seed: { kind: 'document', id: 'page-1' }, links, seeds: [seed('document')],
    readers: [listed(TICKET_DOCUMENTS, 'inverse', ['t1'], calls)], continuation: memoryCodec(),
  })
  await assert.rejects(run(['document.tickets', 'document.backlinks']), RelatedGroupError)
  await assert.rejects(run(['ticket.documents']), RelatedGroupError)
  await assert.rejects(run(['crm_record.tickets']), RelatedGroupError)
  assert.equal(calls.length, 0)
})

test('a continuation is bound to the viewer, the seed, the group and the page size', async () => {
  const calls: RelatedGroupRequest[] = []
  const codec = memoryCodec()
  const run = (input: {
    viewer?: typeof viewer; id?: string; links?: string[]; cursor?: string | null; limit?: number
  }) =>
    relatedEntities({
      viewer: input.viewer ?? viewer, seed: { kind: 'ticket', id: input.id ?? 'ticket-1' }, links: input.links ?? ['ticket.documents'],
      limit: input.limit, cursor: input.cursor, seeds: [seed('ticket')],
      readers: [
        listed(TICKET_DOCUMENTS, 'forward', ['d1', 'd2', 'd3', 'd4', 'd5'], calls),
        listed(MESSAGE_PRESENTS, 'inverse', ['m1'], calls),
      ],
      continuation: codec, now: () => 1_000,
    })
  const first = await run({ limit: 2 })
  const page = first.groups[0]
  if (page.state !== 'found') return assert.fail('two rows are a page')
  assert.deepEqual(page.cards.map((card) => card.ref.id), ['d1', 'd2'])
  const next = page.next as string

  calls.length = 0
  const second = await run({ cursor: next, limit: 25 })
  // The continuation's own page size holds (2 plus one, not the 25 asked), and only its group is
  // read, from where the page ended: past the second row.
  assert.deepEqual(calls.map((call) => [call.take, call.after]), [[3, '1']])
  const resumed = second.groups[0]
  if (resumed.state !== 'found') return assert.fail('three rows remain')
  assert.deepEqual(resumed.cards.map((card) => card.ref.id), ['d3', 'd4'])
  assert.equal(resumed.more, true)

  for (const replay of [
    { cursor: next, viewer: { ...viewer, userId: 'ben' } },
    { cursor: next, viewer: { ...viewer, teamId: 'team-b' } },
    { cursor: next, id: 'ticket-2' },
    { cursor: next, links: ['ticket.presented_in'] },
    { cursor: 'not-a-token' },
  ]) {
    await assert.rejects(run(replay as Parameters<typeof run>[0]), RelatedEntityCursorError)
  }
})

test('a continuation expires', async () => {
  const codec = memoryCodec()
  let now = 1_000
  const run = (cursor?: string | null) => relatedEntities({
    viewer, seed: { kind: 'ticket', id: 'ticket-1' }, links: ['ticket.documents'], cursor, limit: 1, now: () => now,
    seeds: [seed('ticket')], readers: [listed(TICKET_DOCUMENTS, 'forward', ['d1', 'd2'])], continuation: codec,
  })
  const first = await run()
  const next = first.groups[0].state === 'found' ? first.groups[0].next : null
  assert.ok(next)
  now += 11 * 60 * 1000
  await assert.rejects(run(next), RelatedEntityCursorError)
})

test('a group withheld for a section says so and its reader is not run', async () => {
  const calls: RelatedGroupRequest[] = []
  const result = await relatedEntities({
    viewer, seed: { kind: 'document', id: 'page-1' }, seeds: [seed('document')],
    readers: [
      { link: TICKET_DOCUMENTS, direction: 'inverse', notOffered: 'section_disabled' },
      listed(DOCUMENT_LINKS, 'inverse', ['d9'], calls),
    ],
    continuation: memoryCodec(),
  })
  assert.deepEqual(result.groups[0], { group: 'document.tickets', state: 'not_offered', reason: 'section_disabled' })
  assert.equal(result.groups[1].state, 'found')
  assert.equal(calls.length, 1)
})

test('a reader that cannot name where its next page starts is a fault, never a silent restart', async () => {
  await assert.rejects(relatedEntities({
    viewer, seed: { kind: 'ticket', id: 'ticket-1' }, limit: 1, seeds: [seed('ticket')],
    readers: [{
      link: TICKET_DOCUMENTS, direction: 'forward',
      read: async () => [{ card: cardOf('document', 'd1'), position: '' }, { card: cardOf('document', 'd2'), position: '2' }],
    }],
    continuation: memoryCodec(),
  }), /no position/)
})

// The fourth caller (phases.md → step 3): a group that is neither local nor
// ticket-centred must fit the function as it is. A customer's mail threads are
// answered by the mail provider, so the edge is `external` and the far kind
// already exists. Nothing here ships; it proves the shape needs no change.
const RECORD_TICKETS = defineLinkType({
  id: 'crm_record.tickets', labelKey: 'links.crm_record.tickets', source: 'join', from: 'crm_record', to: 'ticket',
  inverse: { id: 'ticket.customer', labelKey: 'links.ticket.customer' },
})
const RECORD_MAIL_THREADS = defineLinkType({
  id: 'crm_record.mail_threads', labelKey: 'links.crm_record.mail_threads', source: 'external',
  from: 'crm_record', to: 'mail_thread',
  inverse: { id: 'mail_thread.customer', labelKey: 'links.mail_thread.customer' },
})

const slow = (ms: number) => new Promise<'never'>((resolve) => setTimeout(() => resolve('never'), ms))

test('a remote authority is cut off and reported; local groups are neither delayed nor blamed', async () => {
  const local: RelatedGroupRequest[] = []
  const base = {
    viewer, seed: { kind: 'crm_record', id: 'deepcrm/person/r1' } as const, seeds: [seed('crm_record')],
    remoteDeadlineMs: 20,
  }
  const timeout = await relatedEntities({
    ...base,
    readers: [
      { link: RECORD_MAIL_THREADS, direction: 'forward', read: () => slow(1_000) },
      { link: RECORD_MAIL_THREADS, direction: 'inverse', read: () => slow(1_000) },
      listed(RECORD_TICKETS, 'forward', ['t1'], local),
    ],
    continuation: memoryCodec(),
  })
  // Only the end that leaves the seed runs: the customer's mail threads, not a thread's customer.
  assert.deepEqual(timeout.groups.map((group) => group.state), ['unavailable', 'found'])
  assert.equal('more' in timeout.groups[0], false, 'an unavailable group carries no rows and no more')
  const failed = await relatedEntities({
    ...base,
    readers: [{ link: RECORD_MAIL_THREADS, direction: 'forward', read: async () => { throw new Error('provider down') } }],
    continuation: memoryCodec(),
  })
  assert.deepEqual(failed.groups, [{ group: 'crm_record.mail_threads', state: 'unavailable' }])
  const answered = await relatedEntities({
    ...base,
    readers: [{
      link: RECORD_MAIL_THREADS, direction: 'forward',
      read: async ({ take }) => [{ card: cardOf('mail_thread', 'a/inbox/t1'), position: 'p1' }].slice(0, take),
    }],
    continuation: memoryCodec(),
  })
  assert.equal(answered.groups[0].state === 'found' && answered.groups[0].labelKey, 'links.crm_record.mail_threads')
  // A local authority that fails is a fault of our own and is not hidden behind a state.
  await assert.rejects(relatedEntities({
    viewer, seed: { kind: 'ticket', id: 'ticket-1' }, seeds: [seed('ticket')],
    readers: [{ link: MESSAGE_PRESENTS, direction: 'inverse', read: async () => { throw new Error('database gone') } }],
    continuation: memoryCodec(),
  }), /database gone/)
})

test('the service names no kind and no link: a new one fits without a switch here', async () => {
  const source = await readFile(new URL('../src/entity-related.ts', import.meta.url), 'utf8')
  // The service body proper, without its doc comments.
  const code = source.replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  for (const kind of OBJECT_KINDS) {
    assert.equal(code.includes(`'${kind}'`), false, `the service must not switch on the kind ${kind}`)
  }
  for (const link of ['ticket.documents', 'document.links', 'message.presents', 'crm_record']) {
    assert.equal(code.includes(link), false, `the service must not name ${link}`)
  }
  assert.equal(code.includes("'external'"), false, 'the service treats a source through the authority record alone')
})

test('a group left to its default is bounded by the default page size', async () => {
  const calls: RelatedGroupRequest[] = []
  const ids = Array.from({ length: ENTITY_RELATED_LIMIT_DEFAULT + 2 }, (_value, index) => `d${index}`)
  const result = await relatedEntities({
    viewer, seed: { kind: 'document', id: 'page-1' }, seeds: [seed('document')],
    readers: [listed(TICKET_DOCUMENTS, 'inverse', ids, calls)], continuation: memoryCodec(),
  })
  assert.equal(calls[0].take, ENTITY_RELATED_LIMIT_DEFAULT + 1)
  const group = result.groups[0]
  assert.equal(group.state === 'found' && group.cards.length, ENTITY_RELATED_LIMIT_DEFAULT)
  assert.equal(group.more, true)
})
