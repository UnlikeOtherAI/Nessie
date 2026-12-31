import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  ChannelFileRecordSchema,
  DEFAULT_PAGE_LIMIT,
  isAdminActor,
  PaginationParamsSchema,
} from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { decodeChannelFileCursor, listChannelFiles } from '../services/channel-files.js'
import type { RouteDeps } from './types.js'

const ChannelFileParamsSchema = z.object({ channelId: z.string().uuid() })
const ChannelFileQuerySchema = PaginationParamsSchema.extend({ threadId: z.string().uuid().optional() })

/**
 * A conversation's files, a page at a time, for the Files tab a person opens
 * beside its messages. A reader for a screen: it has no agent tool and no MCP
 * mirror, and it answers a room the caller may not open as missing.
 */
export const registerChannelFileRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.get('/api/v1/messaging/channels/:channelId/files', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(ChannelFileParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(ChannelFileQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const cursor = query.cursor ? decodeChannelFileCursor(query.cursor) : null
    if (query.cursor && !cursor) {
      sendApiError(reply, 400, 'INVALID_CURSOR', 'This page of files is no longer available')
      return reply
    }

    const page = await listChannelFiles(prisma, {
      channelId: params.channelId,
      threadId: query.threadId,
      cursor,
      limit: query.limit ?? DEFAULT_PAGE_LIMIT,
      personDisplays: deps.personDisplays,
      reader: {
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        sourceActor: actorContext,
        teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity,
        uoaTeamRoles: actorContext.actionContext.uoaTeamRoles,
        userId: actorContext.actor.actorId,
      },
    })
    if (!page) {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
      return reply
    }
    return createApiResponse(ChannelFileRecordSchema.array().parse(page.data), page.meta)
  })
}
