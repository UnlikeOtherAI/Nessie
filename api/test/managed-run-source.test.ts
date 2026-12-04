import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createManagedRunSourceReader } from '../src/services/managed-run-source.js'

const caller = (actorId: string, teamId = 'team'): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId, roles: ['owner'] },
  tenant: { organizationId: 'org', teamId },
  actionContext: { requestId: 'source-audit' },
})

const allocation = {
  endedAt: null, messagingSharedAt: null, personalOwnerSub: 'phone-owner-sub', numberId: 'number',
  endpoint: { organizationId: 'org', teamId: 'team', status: 'active' },
}
const rows = [
  { id: 'crm', agentId: 'agent', crmWatch: {
    organizationId: 'org', teamId: 'team', userId: 'owner', authorityId: 'authority', objectId: 'object', recordId: 'record',
  } },
  { id: 'sms', agentId: 'agent', personalSmsAccess: { endpoint: { smsAllocations: [allocation] } } },
  { id: 'guest', agentId: 'agent', guestBookingAllocation: allocation, guestBookingKind: 'sms' },
  { id: 'voice', agentId: 'agent', guestBookingAllocation: { ...allocation, messagingSharedAt: new Date() },
    guestBookingKind: 'voice' },
  { id: 'email', agentId: 'agent', admittedMailbox: { id: 'mailbox', agentId: 'agent', principalUserId: 'owner' } },
]

const fixture = () => {
  let membership = true
  const prisma = {
    agentTrigger: { findMany: async ({ where }: {
      where: { AND: [{ id?: string; agentId?: string }, { retiredAt: null }] }
    }) => {
      const [target, scope] = where.AND
      assert.equal(scope.retiredAt, null)
      return rows.filter(row => target.id ? target.id === row.id : target.agentId === row.agentId)
    } },
    teamMember: { findFirst: async () => membership ? { teamId: 'team' } : null,
      count: async () => membership ? 1 : 0 },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => membership ? { id: 'membership' } : null,
      findUnique: async () => membership ? { deactivatedAt: null, role: 'owner' } : null },
    user: { findUnique: async ({ where }: { where: { id: string } }) => ({
      uoaSub: where.id === 'phone-owner' ? 'phone-owner-sub' : null,
    }) },
    commsCrmAuthority: { findUnique: async () => ({ id: 'authority', provider: 'deepcrm' }) },
    agentMailbox: { findFirst: async ({ where }: { where: { teamId: string } }) => where.teamId === 'team'
      ? { agentId: 'agent', principalUserId: 'owner' } : null },
    agent: { findFirst: async () => ({ id: 'agent', agentKind: 'personal_assistant', parentAgentId: null }) },
  } as unknown as PrismaClient
  return {
    reader: (actor: AuthorizedActionContext) => createManagedRunSourceReader({ prisma }, actor),
    revoke: () => { membership = false },
  }
}

test('CRM and admitted email doorways follow the source owner and selected team', async () => {
  const { reader, revoke } = fixture()
  const crm = { kind: 'crmWatch', href: '/comms/records/deepcrm/team/object/record' }
  const email = { kind: 'agentEmail', href: '/admin/agents/agent/mailbox' }
  const owner = reader(caller('owner'))
  assert.deepEqual(await owner.forAgent('agent'), [crm, email])
  assert.deepEqual(await owner.forTrigger('crm'), crm)
  assert.deepEqual(await owner.forTrigger('email'), email)
  for (const actor of [caller('other-owner'), caller('owner', 'other-team')]) {
    assert.deepEqual(await reader(actor).forAgent('agent'), [])
    assert.equal(await reader(actor).forTrigger('crm'), null)
    assert.equal(await reader(actor).forTrigger('email'), null)
  }
  revoke()
  assert.deepEqual(await reader(caller('owner')).forAgent('agent'), [])
})

test('personal texts and guest bookings expose only the current owner’s number settings', async () => {
  const { reader, revoke } = fixture()
  const actor = caller('phone-owner')
  const owner = reader(actor)
  const sms = { kind: 'ownerSms', href: '/admin/teams/team/phone-numbers/number' }
  const guest = { kind: 'guestBooking', href: sms.href }
  assert.deepEqual(await owner.forAgent('agent'), [sms, guest])
  assert.deepEqual(await owner.forTrigger('sms'), sms)
  assert.deepEqual(await owner.forTrigger('guest'), guest)
  assert.deepEqual(await owner.forTrigger('voice'), guest)
  for (const outsider of [caller('unrelated'), caller('phone-owner', 'other-team')]) {
    assert.deepEqual(await reader(outsider).forAgent('agent'), [])
    assert.equal(await reader(outsider).forTrigger('sms'), null)
    assert.equal(await reader(outsider).forTrigger('voice'), null)
  }
  revoke()
  assert.deepEqual(await reader(actor).forAgent('agent'), [])
})
