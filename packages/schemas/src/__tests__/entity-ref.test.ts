import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildEntityPath,
  buildNessieResourcePath,
  decodeCompositeEntityId,
  encodeCompositeEntityId,
  EntitySearchQuerySchema,
  formatEntityRef,
  KINDS,
  OBJECT_KINDS,
  parseEntityRef,
  parseObjectKind,
  SEARCH_KINDS,
} from '../index.js'

describe('the kind record', () => {
  it('has one entry per kind with a label key of its own name', () => {
    assert.deepEqual(Object.keys(KINDS).sort(), [...OBJECT_KINDS].sort())
    for (const kind of OBJECT_KINDS) assert.equal(KINDS[kind].labelKey, `kinds.${kind}`)
    for (const kind of SEARCH_KINDS) assert.ok(OBJECT_KINDS.includes(kind))
  })

  // The record replaces the link formatter's switch; until the link tranche
  // deletes that switch, both must give the same destination for every kind it knows.
  it('gives the link formatter’s destination for each of its sixteen kinds', () => {
    const id = 'a1/b'
    const cases: [Record<string, unknown>, string | null][] = [
      [{ kind: 'agent', id }, buildEntityPath('agent', { id })],
      [{ kind: 'executor', id }, buildEntityPath('computer', { id })],
      [{ kind: 'terminal', id, executorId: 'c1' }, buildEntityPath('terminal', { id, computerId: 'c1' })],
      [{ kind: 'trigger', id }, buildEntityPath('trigger', { id })],
      [{ kind: 'task_set', id }, buildEntityPath('task_set', { id })],
      [{ kind: 'channel', id }, buildEntityPath('channel', { id })],
      [{ kind: 'conversation', id, channelId: 'c1' }, buildEntityPath('conversation', { id, channelId: 'c1' })],
      [{ kind: 'message', id, channelId: 'c1', threadId: 't1' },
        buildEntityPath('message', { id, channelId: 'c1', threadId: 't1' })],
      [{ kind: 'message', id, channelId: 'c1', threadId: 't1', rootMessageId: 'r1' },
        buildEntityPath('message', { id, channelId: 'c1', threadId: 't1', rootMessageId: 'r1' })],
      [{ kind: 'project', id }, buildEntityPath('project', { id })],
      [{ kind: 'board', id, projectId: 'p1' }, buildEntityPath('board', { id, projectId: 'p1' })],
      [{ kind: 'ticket', id, projectId: 'p1' }, buildEntityPath('ticket', { id, projectId: 'p1' })],
      [{ kind: 'dashboard', id, projectId: 'p1' }, buildEntityPath('dashboard', { id, projectId: 'p1' })],
      [{ kind: 'space', id }, buildEntityPath('space', { id })],
      [{ kind: 'document', id, spaceId: 's1' }, buildEntityPath('document', { id, spaceId: 's1' })],
      [{ kind: 'app', id }, buildEntityPath('app', { id })],
      [{ kind: 'connection', id }, buildEntityPath('connection', { id })],
      [{ kind: 'connection', id, accountKind: 'mailbox' }, buildEntityPath('connection', { id, accountKind: 'mailbox' })],
    ]
    for (const [input, path] of cases) assert.equal(buildNessieResourcePath(input), path, String(input.kind))
  })

  it('refuses a missing parent the way the formatter does, and a kind without a page has no path', () => {
    assert.throws(() => buildEntityPath('ticket', { id: 't1', projectId: ' ' }), /projectId is required/)
    assert.equal(buildEntityPath('memory', null), null)
    assert.equal(buildEntityPath('person', { id: 'u1', directChannelId: null }), '/channels')
  })
})

describe('references', () => {
  it('format and parse back, versions included, and old kind spellings still parse', () => {
    for (const ref of [{ kind: 'ticket', id: '6a1f' }, { kind: 'document', id: '9c2e', version: 'v3' }] as const) {
      assert.deepEqual(parseEntityRef(formatEntityRef(ref)), ref)
    }
    assert.deepEqual(parseEntityRef('executor:7'), { kind: 'computer', id: '7' })
    assert.equal(parseObjectKind('workflow'), null)
    assert.equal(parseEntityRef('ticket:'), null)
    assert.equal(parseEntityRef('not a ref'), null)
  })

  it('round-trip a composite id whose parts hold separators', () => {
    const id = encodeCompositeEntityId('mail_thread', ['gmail', 'ada@example.com', 'thr/1@x'])
    const ref = parseEntityRef(formatEntityRef({ kind: 'mail_thread', id }))
    assert.equal(ref?.id, id)
    assert.deepEqual(decodeCompositeEntityId('mail_thread', id), ['gmail', 'ada@example.com', 'thr/1@x'])
    assert.equal(decodeCompositeEntityId('crm_record', 'only/two'), null)
  })
})

describe('the search request', () => {
  it('parses a kind list, refuses unknown kinds and a cursor over several kinds', () => {
    assert.deepEqual(EntitySearchQuerySchema.parse({ query: ' ab ', kinds: 'ticket,message' }),
      { query: 'ab', mode: 'lexical', kinds: ['ticket', 'message'] })
    assert.equal(EntitySearchQuerySchema.safeParse({ query: 'ab', kinds: 'ticket,dashboard' }).success, false)
    assert.equal(EntitySearchQuerySchema.safeParse({ query: 'ab', kinds: 'ticket,message', cursor: 'x' }).success, false)
    assert.equal(EntitySearchQuerySchema.safeParse({ query: 'ab', kinds: 'ticket', cursor: 'x' }).success, true)
    assert.equal(EntitySearchQuerySchema.safeParse({ query: 'a' }).success, false)
  })
})
