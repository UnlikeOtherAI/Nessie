import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildEntityPath,
  decodeCompositeEntityId,
  encodeCompositeEntityId,
  EntitySearchQuerySchema,
  formatEntityRef,
  KINDS,
  OBJECT_KINDS,
  parseEntityPath,
  parseEntityRef,
  parseObjectKind,
  SEARCH_KINDS,
  type KindPathTargets,
  type ObjectKind,
} from '../index.js'

const targets: { [K in ObjectKind]: KindPathTargets[K] } = {
  agent: { id: 'a1' },
  app: { id: 'app/1' },
  board: { id: 'b1', projectId: 'p1' },
  channel: { id: 'c1' },
  computer: { id: 'm1' },
  connection: { id: 'acct1', accountKind: 'mailbox' },
  conversation: { id: 'th1', channelId: 'c1' },
  crm_record: { provider: 'deepcrm', teamId: 't1', recordId: 'r1', surface: 'customers' },
  dashboard: { id: 'd1', projectId: 'p1' },
  document: { id: 'pg/1?x', spaceId: 'sp 1' },
  mail_message: { id: 'em1', agentId: 'a1', conversationId: 'ec1' },
  mail_thread: { source: 'gmail', accountId: 'ada@example.com', threadId: 'thr/1' },
  memory: null,
  message: { id: 'msg1', channelId: 'c1', threadId: 'th1', rootMessageId: 'msg1' },
  person: { id: 'u1', directChannelId: 'dm1' },
  project: { id: 'p1' },
  space: { id: 'sp1' },
  task_set: { id: 'ts1' },
  terminal: { id: 'ses1', computerId: 'm1' },
  ticket: { id: 'tk1', projectId: 'p1' },
  trigger: { id: 'tr1' },
}

describe('the kind record', () => {
  it('has one entry per kind with a label key of its own name', () => {
    assert.deepEqual(Object.keys(KINDS).sort(), [...OBJECT_KINDS].sort())
    for (const kind of OBJECT_KINDS) assert.equal(KINDS[kind].labelKey, `kinds.${kind}`)
    for (const kind of SEARCH_KINDS) assert.ok(OBJECT_KINDS.includes(kind))
  })

  it('round-trips every linkable kind through parseEntityPath, as paths and full URLs', () => {
    for (const kind of OBJECT_KINDS) {
      const target = targets[kind]
      const path = buildEntityPath(kind, target)
      if (target === null) {
        assert.equal(path, null)
        continue
      }
      assert.ok(path)
      for (const value of [path, `https://acme.nessie.works${path}`]) {
        const parsed = parseEntityPath(value)
        if (kind === 'person') {
          // A person has no page of their own; their card opens their direct channel.
          assert.equal(parsed?.kind, 'channel', value)
          assert.deepEqual(parsed?.target, { id: 'dm1' }, value)
          continue
        }
        assert.equal(parsed?.kind, kind, value)
        assert.deepEqual(parsed?.target, target, value)
        assert.deepEqual(parsed && buildEntityPath(parsed.kind, parsed.target), path, value)
      }
    }
    assert.equal(parseEntityPath('https://user:pw@acme.nessie.works/projects/p1'), null)
    assert.equal(parseEntityPath('/projects/%E0%A4%A'), null)
    assert.equal(parseEntityPath('javascript:alert(1)'), null)
    assert.deepEqual(
      parseEntityPath('/knowledge-base/spaces/sp1'),
      parseEntityPath('http://localhost:5455/knowledge-base/spaces/sp1/'),
    )
  })

  it('parses older message and document search spellings and legacy connection addresses', () => {
    assert.deepEqual(parseEntityPath('/channels/c1/threads/t1?messageId=m1'), {
      kind: 'message', ref: { kind: 'message', id: 'm1' }, target: { id: 'm1', channelId: 'c1', threadId: 't1' },
    })
    assert.deepEqual(parseEntityPath('/knowledge-base?spaceId=s1&pageId=p1'), {
      kind: 'document', ref: { kind: 'document', id: 'p1' }, target: { id: 'p1', spaceId: 's1' },
    })
    assert.equal(parseEntityPath('/settings/accounts/comms:acct1')?.ref.id, 'acct1')
    assert.equal(parseEntityPath('/admin/computers/m1/sessions/s1')?.kind, 'terminal')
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
