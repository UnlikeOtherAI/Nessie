import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { readWorkerMentionPeople } from './mention-people.js'

const actor = { actor: { actorType: 'user', actorId: 'viewer' },
  tenant: { organizationId: 'org', teamId: 'team' },
  actionContext: { uoaIdentity: { sub: 'subject' } },
} as unknown as AuthorizedActionContext
const prisma = (visibility: 'public' | 'private') => ({
  channel: { findFirst: async ({ select }: { select: Record<string,unknown> }) => select.projectId
    ? { projectId: 'project', teamId: 'hidden', systemChannelType: null }
    : { organizationId: 'org', organization: { externalOrgId: 'uoa-org' },
      systemChannelType: null, type: 'standard', visibility,
      members: [{ userId: 'member' }, { userId: 'removed-person' }] } },
  project: { findUnique: async () => ({ teamId: 'team', teams: [] }) },
  user: { findMany: async () => { throw new Error('Never read a durable SSO human profile') } },
}) as unknown as PrismaClient

test('worker mentions use original selected-team authority and current UOA membership', async () => {
  const inputs: unknown[] = []
  const readers = {
    listTeamPeople: async (_db: unknown,input: unknown) => {
      inputs.push(input)
      return [{ userId: 'member' }, { userId: 'other-current-person' }]
    },
    createPersonReader: (_db: unknown,input: unknown) => async (ids: readonly string[]) => {
      inputs.push(input,ids)
      return new Map([['member','Current renamed person'],['other-current-person','Other person']])
    },
  } as unknown as Parameters<typeof readWorkerMentionPeople>[2]
  const people = await readWorkerMentionPeople({ prisma: prisma('private') }, {
    organizationId: 'org', channelId: 'channel', actorContext: actor,
  },readers)
  assert.deepEqual(people,[{ userId: 'member', displayName: 'Current renamed person' }])
  assert.deepEqual(inputs,[{ organizationId: 'org', teamId: 'team', uoaIdentity: actor.actionContext.uoaIdentity },
    { organizationId: 'org', teamId: 'team', actorContext: actor },['member']])
})

test('a context-free machine mention cannot acquire a UOA human directory', async () => {
  const machine = { ...actor, actor: { actorType: 'agent', actorId: 'machine', roles: [] },
    actionContext: {},
  } as unknown as AuthorizedActionContext
  const people = await readWorkerMentionPeople({ prisma: prisma('public') }, {
    organizationId: 'org', channelId: 'channel', actorContext: machine,
  })
  assert.deepEqual(people,[])
})
