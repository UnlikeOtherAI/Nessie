import assert from 'node:assert/strict'
import test from 'node:test'
import type { Agent, AgentMailbox, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { canUserReadRunDerivedRecord, type RunDerivedReadFacts } from '../src/run-disclosure.js'

const id = '74000000-0000-4000-8000-000000000041'
const other = '74000000-0000-4000-8000-000000000042'
const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: id, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'run-read-facts' } })
const input = { organizationId: id, userId: id, runId: id, sourceActor: actor,
  liveEntitlements: { kind: 'local' as const, organizationId: id, userId: id }, uoaIdentity: undefined }
const facts: RunDerivedReadFacts = { organizationId: id, userId: id, teamId: id,
  uoaMembershipVerified: false, runId: id, basis: [], source: { id, agentId: id,
    thread: { channelId: id, channel: { systemChannelType: null, agentMailbox: null }, emailConversation: null },
    triggerMessage: null } }

test('a joined child-run source reuses the canonical reader without per-child queries', async () => {
  // This fake stands for an already collected, ordinary channel run, without mailbox or private provenance.
  const prisma = new Proxy({}, { get: (_target, key) => assert.fail(`unexpected repeat: ${String(key)}`) }) as PrismaClient
  assert.equal(await canUserReadRunDerivedRecord(prisma, { ...input, readFacts: facts }), true)
  assert.equal(await canUserReadRunDerivedRecord(prisma, { ...input,
    readFacts: { ...facts, source: null } }), false)
})

test('a child source from another reader, organization, team, run or proof kind is not reused', async () => {
  for (const mismatch of [{ organizationId: other }, { userId: other }, { teamId: other },
    { runId: other }, { uoaMembershipVerified: true }]) {
    let checked = 0
    // A fresh canonical source lookup finds no entitled run. Prepared facts cannot revive it.
    const prisma = { run: { findFirst: async () => { checked++; return null } } } as unknown as PrismaClient
    assert.equal(await canUserReadRunDerivedRecord(prisma, { ...input,
      readFacts: { ...facts, ...mismatch } }), false)
    assert.equal(checked, 1)
  }
})

test('a carried denied proof cannot use even an unrestricted prepared child source', async () => {
  const prisma = new Proxy({}, { get: () => assert.fail('denied readers stop before product reads') }) as PrismaClient
  assert.equal(await canUserReadRunDerivedRecord(prisma, { ...input,
    liveEntitlements: { kind: 'denied' }, readFacts: facts }), false)
})

test('a child sourced from email keeps mailbox principal, team and visibility checks with no repeated reads', async () => {
  const source = { ...facts.source!, thread: { ...facts.source!.thread,
    channel: { systemChannelType: 'agent_email', agentMailbox: { id, teamId: id } } } }
  // Only the fields consumed by the canonical authority are needed: this is an ordinary owned agent's mailbox.
  const agent = { id, organizationId: id, deletedAt: null, parentAgentId: null,
    ownerUserId: id, agentKind: 'shared', systemManaged: false, visibility: 'team', executionMode: 'managed',
    mailboxInTeam: true, userVisible: true } as Agent & { mailboxInTeam: boolean; userVisible: boolean }
  const mailbox = { id, organizationId: id, teamId: id, agentId: id,
    principalUserId: null, retiredAt: null, deletedAt: null } as AgentMailbox
  const authority = { agentId: id, organizationId: id, userId: id, teamId: id,
    uoaMembershipVerified: false, accessible: true, localMembership: { role: 'member', deactivatedAt: null } }
  const prepared = { agent, mailbox, authority, teamMember: true }
  const prisma = new Proxy({}, { get: (_target, key) => assert.fail(`unexpected mailbox repeat: ${String(key)}`) }) as PrismaClient
  const read = (mailboxAuthority: typeof prepared) => canUserReadRunDerivedRecord(prisma,
    { ...input, readFacts: { ...facts, source, mailboxAuthority } })
  assert.equal(await read(prepared), true)
  assert.equal(await read({ ...prepared, mailbox: { ...mailbox, principalUserId: other } }), false)
  assert.equal(await read({ ...prepared, teamMember: false }), false)
  assert.equal(await read({ ...prepared, agent: { ...agent, userVisible: false } }), false)
  assert.equal(await read({ ...prepared, agent: { ...agent, mailboxInTeam: false } }), false)
})
