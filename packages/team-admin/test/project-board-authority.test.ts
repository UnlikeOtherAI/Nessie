import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { canActorEditProjectBoards, canMemberEditProjectBoards } from '../src/resource-authority.js'
import { canPostInTicketWorkThread } from '../src/ticket-work-thread.js'

const id = '00000000-0000-4000-8000-000000000001'
test('bound board editing requires live selected-team authority and never a mirrored owner role', async () => {
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    organizationMember: { findFirst: async () => { throw new Error('local mirror read') } },
    project: { count: async () => 1 }, projectMember: { count: async () => 0 },
  } as unknown as PrismaClient
  const input = { organizationId: id, userId: id, projectId: id, teamId: id }
  assert.equal(await canMemberEditProjectBoards(prisma, { ...input, isOrganizationAdmin: true }), false)
  const live = { kind: 'uoa' as const, organizationId: id, userId: id, organizationRole: 'admin',
    teamIds: [id], teamRoles: {} }
  assert.equal(await canMemberEditProjectBoards(prisma, { ...input, liveEntitlements: live }), true)
  assert.equal(await canMemberEditProjectBoards(prisma, { ...input,
    liveEntitlements: { ...live, userId: 'another-person' } }), false)
  assert.equal(await canMemberEditProjectBoards(prisma, { ...input,
    liveEntitlements: { ...live, teamIds: [] } }), false)
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'board-authority' } })
  const decision = { status: 'allowed' as const, entitlements: live, recheckBy: new Date(Date.now() + 20_000) }
  const receipt = {} as HumanAuthorityReceipt
  const admission = Object.assign(async () => decision, { prepare: async () => ({ decision, receipt }),
    consume: async () => decision }) as HumanAuthorityAdmission
  assert.equal(await canActorEditProjectBoards(prisma, actor, id), false)
  const prepared = (await prepareActorHumanAuthority(admission, actor)).actorContext!
  assert.equal(await canActorEditProjectBoards(prisma, prepared, id), true)
  assert.equal(await canActorEditProjectBoards(prisma, JSON.parse(JSON.stringify(prepared)), id), false)
})

test('a work thread in a bound organisation admits a board editor with the request’s live authority', async () => {
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    organizationMember: { findFirst: async () => { throw new Error('local mirror read') } },
    project: { count: async () => 1, findUnique: async () => ({ teamId: id, teams: [] }) },
    projectMember: { count: async () => 0 },
  } as unknown as PrismaClient
  const thread = { organizationId: id, projectId: id, taskId: id, agentId: id }
  // Without the request's live entitlements nobody may write there, the owner included.
  assert.equal(await canPostInTicketWorkThread(prisma, { thread, userId: id, isOrganizationAdmin: true }), false)
  const live = { kind: 'uoa' as const, organizationId: id, userId: id, organizationRole: 'owner',
    teamIds: [id], teamRoles: {} }
  assert.equal(await canPostInTicketWorkThread(prisma, { thread, userId: id, liveEntitlements: live }), true)
  assert.equal(await canPostInTicketWorkThread(prisma, { thread, userId: id,
    liveEntitlements: { ...live, teamIds: [] } }), false)
})
