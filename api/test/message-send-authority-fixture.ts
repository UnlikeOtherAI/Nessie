import assert from 'node:assert/strict'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** Valid destination ids and the sender capture used by the two message Prisma fakes. */
export const MESSAGE_CHANNEL_ID = '10000000-0000-4000-8000-000000000001'
export const MESSAGE_THREAD_ID = '10000000-0000-4000-8000-000000000002'
export const MESSAGE_SENDER_CONTEXT: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: 'user-1', roles: ['member'] },
  tenant: { organizationId: 'org-1', teamId: 'team-1' },
  actionContext: { requestId: 'message-send-fixture' },
}

export const MESSAGE_CHANNEL_AUTHORITY = {
  organization: { externalOrgId: null }, team: { externalTeamId: null }, teamId: 'team-1', type: 'group',
}
export const MESSAGE_TEAM_MEMBER = {
  findUnique: async ({ where }: { where: { teamId_userId: { teamId: string; userId: string } } }) => {
    assert.deepEqual(where.teamId_userId, { teamId: 'team-1', userId: 'user-1' })
    return { role: 'member' }
  },
}
