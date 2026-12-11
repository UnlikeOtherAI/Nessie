import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildEntityPath, defineLinkType, ENTITY_LINK_SOURCES, encodeCompositeEntityId, KINDS, OBJECT_KINDS,
  RelatedGroupSchema, type EntityCard,
} from '@nessie/schemas'

import {
  relatedEntities, type AnyRelatedGroupReader, type AnyRelatedSeedReader, type RelatedContinuation,
} from '../src/index.js'

/**
 * The fourth-caller rule (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md →
 * "The fourth caller"): before any further placement, one group that is neither
 * local nor ticket-centred must fit `relatedEntities` without a new kind switch
 * or a new `source` value.
 *
 * Candidate 1, a customer's mail threads through connected mail (CL-R4), is
 * written here against the real service with nothing added to it: a link
 * declaration, a remote reader and a card for a kind that already exists.
 * Candidate 2, a row in a team table (TB-R1), is pinned as the thing that does
 * NOT fit: it has no kind and no source in the closed vocabularies, so fitting
 * it would change both.
 */

const viewer = { organizationId: 'org-a', teamId: 'team-a', userId: 'ada' }

const CUSTOMER_MAIL_THREADS = defineLinkType({
  id: 'crm_record.mail_threads', labelKey: 'groups.crm_record.mail_threads', source: 'external',
  from: 'crm_record', to: 'mail_thread',
  inverse: { id: 'mail_thread.customers', labelKey: 'groups.mail_thread.customers' },
})

const threadCard = (threadId: string): EntityCard<'mail_thread'> => {
  const target = { source: 'gmail', accountId: 'acct-1', threadId }
  return {
    ref: { kind: 'mail_thread', id: encodeCompositeEntityId('mail_thread', ['gmail', 'acct-1', threadId]) },
    title: `Thread ${threadId}`, context: 'Sales mailbox', state: null, updatedAt: null,
    destination: buildEntityPath('mail_thread', target), visual: null,
  }
}

const customer: AnyRelatedSeedReader = { kind: 'crm_record', admits: async () => true }

const memoryCodec = () => {
  const store = new Map<string, RelatedContinuation>()
  return {
    seal: (payload: RelatedContinuation) => { store.set(`c${store.size}`, payload); return `c${store.size - 1}` },
    open: (token: string): unknown => { const found = store.get(token); if (!found) throw new Error('no'); return found },
  }
}

const mailReader = (read: AnyRelatedGroupReader['read']): AnyRelatedGroupReader => ({
  link: CUSTOMER_MAIL_THREADS, direction: 'forward', read,
})

const ask = (reader: AnyRelatedGroupReader, remoteDeadlineMs = 50) => relatedEntities({
  viewer, seed: { kind: 'crm_record', id: 'record-1' }, links: ['crm_record.mail_threads'], limit: 2,
  seeds: [customer], readers: [reader], continuation: memoryCodec(), remoteDeadlineMs,
})

test('a customer\'s mail threads fit the function: an existing kind, an existing source, nothing added to the service', async () => {
  assert.ok((ENTITY_LINK_SOURCES as readonly string[]).includes(CUSTOMER_MAIL_THREADS.source))
  assert.ok((OBJECT_KINDS as readonly string[]).includes(CUSTOMER_MAIL_THREADS.to))
  const threads = ['t1', 't2', 't3'].map(threadCard)
  const { groups } = await ask(mailReader(async ({ take }) =>
    threads.slice(0, take).map((card, index) => ({ card, position: String(index) }))))
  const [group] = groups
  assert.equal(group?.state, 'found')
  assert.ok(group?.state === 'found')
  assert.deepEqual(group.cards.map((card) => card.title), ['Thread t1', 'Thread t2'])
  assert.equal(group.more, true, 'more comes from the extra thread the reader admitted')
  assert.doesNotThrow(() => RelatedGroupSchema.parse(group))
})

test('a mail provider that does not answer in time is reported as unavailable, never as an empty customer', async () => {
  const { groups } = await ask(mailReader(() => new Promise(() => undefined)), 20)
  assert.deepEqual(groups, [{ group: 'crm_record.mail_threads', state: 'unavailable' }])
})

test('a row in a team table does not fit: it needs a kind and a source that the closed vocabularies do not have', () => {
  // Fitting it would add an entry to the kind record (a new kind) and a source for an edge that lives in
  // another database (a new source value): the two things the rule forbids. If either vocabulary grows,
  // this fails, and the decision in step3-related-sweep.md is read again before the new value is used.
  assert.deepEqual(Object.keys(KINDS).filter((kind) => /table|row|record_field/.test(kind)), [])
  assert.deepEqual([...ENTITY_LINK_SOURCES], ['fk', 'join', 'content', 'identity', 'external'])
})
