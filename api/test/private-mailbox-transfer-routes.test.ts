import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { privateMailboxRecipients, registerPrivateMailboxTransferRoutes } from '../src/routes/private-mailbox-transfer.js'
import { UoaRosterUnavailableError } from '../src/services/uoa-org-roster.js'
import type { RouteDeps } from '../src/routes/types.js'

const organizationId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'
const teamId = '33333333-3333-4333-8333-333333333333'
const mailboxId = '44444444-4444-4444-8444-444444444444'
const recipientUserId = '55555555-5555-4555-8555-555555555555'

const fixture = (input: { own?: boolean; role?: string; actorType?: 'user' | 'agent' } = {}) => {
  const actor: AuthorizedActionContext = {
    actor: { actorId: userId, actorType: input.actorType ?? 'user', roles: [input.role ?? 'member'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: 'private-mailbox-transfer-route' },
  }
  const reads: unknown[] = []
  const app = Fastify()
  registerPrivateMailboxTransferRoutes(app, {
    prisma: { mailboxConnection: { findFirst: async (args: unknown) => {
      reads.push(args)
      return input.own ? { id: mailboxId, organizationId, ownerUserId: userId, teamId: null,
        ownershipRevision: 0 } : null
    } } } as unknown as PrismaClient,
    requireActorContext: () => actor, isJsonContentType: () => true,
    parseHeaderValue: (value: string | undefined) => value,
    allowedCorsOrigins: new Set(['https://app.example.test']), config: { mode: 'local' },
  } as unknown as RouteDeps)
  return { app, reads }
}

for (const role of ['member', 'admin', 'owner']) test(`a ${role} cannot enumerate or transfer someone else's private mailbox`, async () => {
  const f = fixture({ role })
  try {
    const recipients = await f.app.inject({ method: 'GET', url: `/api/v1/comms/mailbox-connections/${mailboxId}/transfer-recipients` })
    assert.equal(recipients.statusCode, 404)
    const transfer = await f.app.inject({ method: 'POST', url: `/api/v1/comms/mailbox-connections/${mailboxId}/transfer`,
      headers: { origin: 'https://app.example.test' }, payload: { recipientUserId } })
    assert.equal(transfer.statusCode, 404)
    assert.deepEqual(f.reads, Array(2).fill({ where: {
      id: mailboxId, organizationId, ownerUserId: userId, teamId: null,
    } }))
  } finally { await f.app.close() }
})

test('agent actors and untrusted origins never reach private transfer admission', async () => {
  const agent = fixture({ own: true, actorType: 'agent' })
  const human = fixture({ own: true })
  try {
    const blocked = await agent.app.inject({ method: 'POST', url: `/api/v1/comms/mailbox-connections/${mailboxId}/transfer`,
      headers: { origin: 'https://app.example.test' }, payload: { recipientUserId } })
    assert.equal(blocked.statusCode, 403)
    const csrf = await human.app.inject({ method: 'POST', url: `/api/v1/comms/mailbox-connections/${mailboxId}/transfer`,
      headers: { origin: 'https://attacker.example' }, payload: { recipientUserId } })
    assert.equal(csrf.statusCode, 403)
    assert.equal(agent.reads.length + human.reads.length, 0)
  } finally { await agent.app.close(); await human.app.close() }
})

test('transfer takes only a selected human id, never team overrides, emails or acceptance states', async () => {
  const f = fixture({ own: true })
  try {
    for (const payload of [{ recipientUserId, teamId }, { email: 'jakub@example.test' },
      { recipientUserId, accepted: true }]) {
      const response = await f.app.inject({ method: 'POST', url: `/api/v1/comms/mailbox-connections/${mailboxId}/transfer`,
        headers: { origin: 'https://app.example.test' }, payload })
      assert.equal(response.statusCode, 400)
    }
    assert.equal(f.reads.length, 0)
  } finally { await f.app.close() }
})

const boundDirectoryFixture = () => {
  const externalOrgId = 'uoa-org'
  const externalTeamId = 'uoa-team'
  const actor: AuthorizedActionContext = {
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId }, actionContext: {
      requestId: 'bound-private-transfer', uoaTeamRoles: { [externalTeamId]: 'member' },
      uoaIdentity: { subject: 'owner-sub', organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 1 },
    },
  }
  const rows = [
    { id: userId, uoaSub: 'owner-sub' },
    { id: recipientUserId, uoaSub: 'recipient-sub' },
    { id: '66666666-6666-4666-8666-666666666666', uoaSub: 'other-team-sub' },
  ].map((row) => ({ ...row, channelMembers: [], statuses: [], createdAt: new Date(0), updatedAt: new Date(0) }))
  const deps = { prisma: {
    organization: { findUnique: async () => ({ externalOrgId }) },
    team: { findFirst: async () => ({ id: teamId, externalOrgId, externalTeamId }) },
    user: { findFirst: async () => null, findMany: async () => rows,upsert:async (args:{where:{uoaSub:string}})=>
      rows.find(row=>row.uoaSub===args.where.uoaSub) },
  } } as unknown as RouteDeps
  // The team endpoint's actual shape has no organisation role or email.
  let subjects = ['owner-sub', 'recipient-sub']
  const directory = {
    identities: {
      list: async () => {throw new Error('Cached roster cannot authorize transfer')},
      listCurrent: async () => [
        { uoaSub: 'owner-sub', email: 'owner@example.test', displayName: 'Owner', orgRole: 'member' },
        { uoaSub: 'recipient-sub', email: 'recipient@example.test', displayName: 'Current profile', orgRole: 'member' },
        { uoaSub: 'other-team-sub', email: 'other@example.test', displayName: 'Other team', orgRole: 'owner' },
      ].filter(member=>subjects.includes(member.uoaSub)),
      invalidateOrganization: () => undefined,
    },
  }
  return { deps, actor, directory, removeRecipient: () => { subjects = ['owner-sub'] } }
}

test('a minimal live team roster uses UOA profiles and excludes people in other teams', async () => {
  const f = boundDirectoryFixture()
  const recipients = await privateMailboxRecipients(f.deps, f.actor, f.directory)
  assert.deepEqual(recipients.map(({ id, email, displayName }) => ({ id, email, displayName })), [{
    id: recipientUserId, email: 'recipient@example.test', displayName: 'Current profile',
  }])
})

test('fresh team removal closes transfer eligibility even while a display profile remains cached', async () => {
  const f = boundDirectoryFixture()
  assert.equal((await privateMailboxRecipients(f.deps, f.actor, f.directory)).length, 1)
  f.removeRecipient()
  assert.deepEqual(await privateMailboxRecipients(f.deps, f.actor, f.directory), [])
})

test('an unavailable profile directory cannot fall back to local or team profile fields', async () => {
  const f = boundDirectoryFixture()
  f.directory.identities.listCurrent = async () => { throw new UoaRosterUnavailableError('Unavailable') }
  await assert.rejects(privateMailboxRecipients(f.deps, f.actor, f.directory), UoaRosterUnavailableError)
})


test('an unidentified fresh recipient is refused before any mailbox ownership transaction',async ()=>{
  const f=boundDirectoryFixture()
  const original=f.directory.identities.listCurrent
  f.directory.identities.listCurrent=async ()=>(await original()).map(member=>member.uoaSub==='recipient-sub'
    ? {...member,displayName:null,email:null}:member) as never
  let transactions=0
  const app=Fastify()
  registerPrivateMailboxTransferRoutes(app,{...f.deps,
    prisma:{...f.deps.prisma,mailboxConnection:{findFirst:async ()=>({id:mailboxId,organizationId,
      ownerUserId:userId,teamId:null,ownershipRevision:0})},
      $transaction:async ()=>{transactions+=1;throw new Error('Unexpected ownership write')}},
    requireActorContext:()=>f.actor,isJsonContentType:()=>true,parseHeaderValue:(value:string)=>value,
    allowedCorsOrigins:new Set(['https://app.example.test']),config:{mode:'local'},
  } as unknown as RouteDeps,f.directory)
  try {
    const response=await app.inject({method:'POST',url:`/api/v1/comms/mailbox-connections/${mailboxId}/transfer`,
      headers:{origin:'https://app.example.test'},payload:{recipientUserId}})
    assert.equal(response.statusCode,403)
    assert.equal(transactions,0)
  } finally {await app.close()}
})
