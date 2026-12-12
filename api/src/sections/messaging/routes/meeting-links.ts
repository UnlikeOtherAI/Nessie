import type { FastifyInstance } from 'fastify'
import {
  CallLinkError,
  CallLinkProviderSchema,
  createCallLinkForTeamUser,
} from '@nessie/team-admin'
import { z } from 'zod'

import { parseInput, sendCreated } from '../../../platform/http.js'
import { sendCallLinkError } from './call-link-error.js'
import type { MessagingSectionDeps } from '../deps.js'

const CreateMeetingLinkBodySchema = z.object({
  teamId: z.string().uuid(),
  provider: CallLinkProviderSchema.optional(),
}).strict()

export const registerMeetingLinkRoutes = (
  app: FastifyInstance,
  deps: MessagingSectionDeps,
): void => {
  const { encryptionKeyRing, prisma, requireActorContext, requireUserActor } = deps

  // Deliberately machine-only in Slice 1. The in-product call flow and the
  // mirrored personal-assistant tool are the planned doorways in later slices.
  app.post('/meetings/links', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(CreateMeetingLinkBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const result = await createCallLinkForTeamUser(
        prisma,
        {
          // The session's tenant, not the one the body's team happens to sit
          // in: a person in two organisations must not mint a link in whichever
          // team id they name. The team is named in the body, so being in it is
          // the entitlement.
          entitlement: 'team_member',
          organizationId: actorContext.tenant.organizationId,
          teamId: body.teamId,
          userId: actorContext.actor.actorId,
          ...(body.provider ? { provider: body.provider } : {}),
        },
        { encryptionSecret: encryptionKeyRing },
      )
      return sendCreated(reply, result)
    } catch (error) {
      if (error instanceof CallLinkError) {
        sendCallLinkError(reply, error)
        return reply
      }
      throw error
    }
  })
}
