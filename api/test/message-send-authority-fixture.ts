import type { AuthorizedActionContext } from '@nessie/schemas'

/** Valid destination ids and the sender capture used by the two message Prisma fakes. */
export const MESSAGE_CHANNEL_ID = '10000000-0000-4000-8000-000000000001'
export const MESSAGE_THREAD_ID = '10000000-0000-4000-8000-000000000002'
export const MESSAGE_SENDER_CONTEXT: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: 'user-1', roles: ['member'] },
  tenant: { organizationId: 'org-1', teamId: 'team-1' },
  actionContext: { requestId: 'message-send-fixture' },
}
