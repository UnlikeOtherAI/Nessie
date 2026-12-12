import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import { localFixtureAdmission, prepareLocalFixtureActor } from '../../worker/test-harness/local-human-authority.js'
import type { SeedScope } from '../../worker/test-harness/pipeline.js'
import { registerCreateThreadMessageRoute } from '../src/routes/thread-message-create.js'
import type { RouteDeps } from '../src/routes/types.js'

/** Inject the actual signed-in message route in the isolated fixture, with no extra listening server. */
export const postLearningFollowup = async (prisma: PrismaClient, scope: SeedScope, threadId: string,
  content: string): Promise<string> => {
  const actor = await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: scope.userId, roles: ['owner'] },
    tenant: { organizationId: scope.organizationId, teamId: scope.teamId, projectId: scope.projectId },
    actionContext: { requestId: `learning-followup:${randomUUID()}`, effectiveUserId: scope.userId },
  }))
  const app = Fastify({ logger: false })
  try {
    registerCreateThreadMessageRoute(app, {
      prisma, requireActorContext: () => actor, humanAuthority: localFixtureAdmission(prisma),
      messageMemoryCaptureConfig: null, realtimeHub: { publishWs: async () => undefined },
      buildChannelRealtimeScopes: () => [], personDisplays: createLivePersonDisplayResolver(),
    } as unknown as RouteDeps)
    const response = await app.inject({ method: 'POST', url: `/api/v1/messaging/threads/${threadId}/messages`,
      payload: { content, agentMentions: [{ agentId: scope.agentId, type: 'agent' }] } })
    if (response.statusCode !== 201) {
      const { error } = response.json<{ error?: { code?: string } }>()
      throw new Error(`Follow-up message route failed (${response.statusCode}, ${error?.code ?? 'unknown'}).`)
    }
    return response.json<{ data: { message: { id: string } } }>().data.message.id
  } finally { await app.close() }
}
