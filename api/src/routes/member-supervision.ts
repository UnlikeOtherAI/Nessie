import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf, writeAuditEntryInTransaction } from '@nessie/db'
import {
  ChannelSupervisionSchema,
  MemberSupervisionSchema,
  applicableGuidance,
  SupervisedConversationListSchema,
  SupervisedMemoryListSchema,
  UpdateMemberSupervisionBodySchema,
  isAdminActor,
  type AuthorizedActionContext,
  type MemberSupervision,
} from '@nessie/schemas'
import {
  buildAccessibleChannelWhere,
  buildSupervisedConversationChannelWhere,
  findSupervisedConversation,
  listSupervisedConversations,
  listSupervisedMemories,
  readMemberRunRules,
  readMemberSupervision,
  readSupervisedMemberIds,
  endStandingPoliciesForAuthorInTransaction,
  removeFromProtectedProjectsInTransaction,
  writeMemberSupervision,
} from '@nessie/team-admin'
import { z } from 'zod'

import { ListThreadMessagesQuerySchema, ThreadMessageRecordSchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listThreadMessages } from '../services/message-read-model.js'
import type { SupervisionStandingDeps } from '../services/member-supervision.js'
import { sendMemberManagementError } from './member-management-errors.js'
import { createMemberStanding, MEMBER_CHANGE_REFUSALS } from './member-standing.js'
import type { RouteDeps } from './types.js'

/**
 * A supervised member (docs/standards/member-supervision.md).
 *
 * - `GET|PUT /api/people/:userId/supervision`: the mark in the selected team.
 *   A team admin marks or unmarks an ordinary member — never themselves,
 *   never an owner or admin — and every change is audited in the same
 *   transaction as the write.
 * - `GET /api/people/:userId/supervision/conversations`, `…/:threadId/messages`
 *   and `…/memories`: the supervisors' read. The reader must be one of the
 *   team's admins, the member an ordinary member supervised in the team, and
 *   the conversation one the supervisors' arm reaches. These routes are the
 *   arm's only callers, so the ordinary conversation list never mixes them in.
 *   They read; nothing here writes to a conversation, and the reader gets no
 *   membership, presence or authority in it.
 * - `GET /api/channels/:channelId/supervision`: whether the room the caller is
 *   in is readable by its team's supervisors, which is what draws the notice.
 */

type MemberSupervisionRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'uoaAssuranceResolver'>
  & Partial<Pick<RouteDeps, 'personDisplays'>>

const UserParamsSchema = z.object({ userId: z.string().uuid() })
const ThreadParamsSchema = UserParamsSchema.extend({ threadId: z.string().uuid() })
const ChannelParamsSchema = z.object({ channelId: z.string().uuid() })
const SupervisedMessagesQuerySchema = ListThreadMessagesQuerySchema.pick({
  before: true, limit: true, rootMessageId: true,
})

export const registerMemberSupervisionRoutes = (
  app: FastifyInstance,
  deps: MemberSupervisionRouteDeps,
  standingDeps: SupervisionStandingDeps = {},
): void => {
  const { prisma, requireActorContext } = deps
  const standingOptions: SupervisionStandingDeps = {
    ...standingDeps,
    rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver, ...standingDeps.rosterDeps },
  }

  /** The member's standing, or a refusal already sent. */
  const standingOf = createMemberStanding(prisma, standingOptions)

  const userParams = (params: unknown, reply: FastifyReply) => parseInput(UserParamsSchema, params, reply)

  app.get('/api/people/:userId/supervision', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = userParams(request.params, reply)
    if (!params) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    if (standing.kind === 'reader_not_admin') {
      sendApiError(reply, 403, 'ORGANIZATION_ADMIN_REQUIRED', "Only the team's admins see who is supervised.")
      return reply
    }
    if (standing.kind === 'refused' && standing.refusal === 'not_in_team') {
      sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'Member not found')
      return reply
    }
    const entry = await readMemberSupervision(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: params.userId,
    })
    const answer: MemberSupervision = {
      userId: params.userId,
      supervised: entry !== null,
      ageBand: entry?.ageBand ?? null,
      ...(standing.kind === 'refused' ? { refusal: standing.refusal } : {}),
    }
    return createApiResponse(MemberSupervisionSchema.parse(answer))
  })

  app.put('/api/people/:userId/supervision', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = userParams(request.params, reply)
    if (!params) return reply
    const body = parseInput(UpdateMemberSupervisionBodySchema, request.body, reply)
    if (!body) return reply
    const standing = await standingOf(request, reply, actorContext, params.userId)
    if (!standing) return reply
    if (standing.kind === 'reader_not_admin') {
      sendApiError(reply, 403, 'ORGANIZATION_ADMIN_REQUIRED', "Only the team's admins change who is supervised.")
      return reply
    }
    if (standing.kind === 'refused') {
      if (standing.refusal === 'not_in_team') sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'Member not found')
      else sendApiError(reply, 403, 'SUPERVISION_REFUSED', MEMBER_CHANGE_REFUSALS[standing.refusal])
      return reply
    }
    const target = { organizationId: standing.organizationId, teamId: standing.teamId, userId: standing.userId }
    const ageBand = body.supervised ? body.ageBand ?? null : null
    const entry = await prisma.$transaction(async (tx) => {
      const previous = await readMemberSupervision(tx, target)
      const written = await writeMemberSupervision(tx, {
        ...target, supervised: body.supervised, ageBand, updatedByUserId: actorContext.actor.actorId,
      })
      // Marked supervised, they leave every admin-only project of the team in this same step;
      // any machine access they gave those projects' triggers ends with it, as on a removal.
      const leftProjectIds = body.supervised ? await removeFromProtectedProjectsInTransaction(tx, target) : []
      if (leftProjectIds.length > 0) {
        await endStandingPoliciesForAuthorInTransaction(tx, {
          actor: { requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId },
          organizationId: target.organizationId, userId: target.userId,
        })
      }
      // Who and when: the audit row is part of the change, so a failed audit
      // rolls the change back rather than leaving an unrecorded mark.
      await writeAuditEntryInTransaction(tx, {
        organizationId: target.organizationId,
        teamId: target.teamId,
        actorType: 'user',
        actorId: actorContext.actor.actorId,
        action: body.supervised ? 'member.supervision.marked' : 'member.supervision.unmarked',
        resourceType: 'member_supervision',
        resourceId: target.userId,
        outcome: 'success',
        metadata: {
          ageBand,
          previous: { supervised: previous !== null, ageBand: previous?.ageBand ?? null },
          ...(body.supervised ? { removedFromProtectedProjectIds: leftProjectIds } : {}),
        },
        requestId: actorContext.actionContext.requestId,
        ipAddress: request.ip ?? null,
        userAgent: request.headers['user-agent'] ?? null,
      })
      return written
    })
    return createApiResponse(MemberSupervisionSchema.parse({
      userId: target.userId, supervised: entry !== null, ageBand: entry?.ageBand ?? null,
    }))
  })

  /** The supervisors' read admits only a team admin reading an ordinary member supervised in the team. */
  const supervisedScope = async (
    request: Parameters<typeof sendMemberManagementError>[0],
    reply: FastifyReply,
    actorContext: AuthorizedActionContext,
    userId: string,
  ) => {
    const standing = await standingOf(request, reply, actorContext, userId)
    if (!standing) return null
    if (standing.kind !== 'member') {
      if (standing.kind === 'refused' && standing.refusal === 'not_in_team') {
        sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'Member not found')
      } else {
        sendApiError(reply, 403, 'SUPERVISION_READ_REFUSED', "Only the team's admins read a supervised member's conversations.")
      }
      return null
    }
    const target = { organizationId: standing.organizationId, teamId: standing.teamId, userId: standing.userId }
    if (!await readMemberSupervision(prisma, target)) {
      sendApiError(reply, 403, 'MEMBER_NOT_SUPERVISED', 'This member is not supervised in this team.')
      return null
    }
    return { organizationId: target.organizationId, teamId: target.teamId, memberUserId: target.userId }
  }

  app.get('/api/people/:userId/supervision/conversations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = userParams(request.params, reply)
    if (!params) return reply
    const scope = await supervisedScope(request, reply, actorContext, params.userId)
    if (!scope) return reply
    return createApiResponse(SupervisedConversationListSchema.parse(await listSupervisedConversations(prisma, scope)))
  })

  app.get('/api/people/:userId/supervision/conversations/:threadId/messages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const query = parseInput(SupervisedMessagesQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    const scope = await supervisedScope(request, reply, actorContext, params.userId)
    if (!scope) return reply
    const conversation = await findSupervisedConversation(prisma, scope, params.threadId)
    if (!conversation) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    const page = await listThreadMessages(prisma, conversation.threadId, {
      sourceActor: actorContext,
      before: query.before,
      // Nothing said before the room held an agent is readable.
      after: new Date(conversation.readableFrom.getTime() - 1).toISOString(),
      limit: query.limit,
      rootMessageId: query.rootMessageId,
      // The reader is the supervisor: a message drawn from a source they
      // cannot open is withheld from them, as from any reader.
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      viewerUserId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      personDisplays: deps.personDisplays,
    })
    return createApiResponse(ThreadMessageRecordSchema.array().parse(page.data), page.meta)
  })

  app.get('/api/people/:userId/supervision/memories', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = userParams(request.params, reply)
    if (!params) return reply
    const scope = await supervisedScope(request, reply, actorContext, params.userId)
    if (!scope) return reply
    return createApiResponse(SupervisedMemoryListSchema.parse(await listSupervisedMemories(prisma, scope)))
  })

  app.get('/api/channels/:channelId/supervision', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(ChannelParamsSchema, request.params, reply)
    if (!params) return reply
    const organizationId = actorContext.tenant.organizationId
    const teamId = selectedTeamIdOf(actorContext.tenant)
    const channel = await prisma.channel.findFirst({
      where: { id: params.channelId, ...buildAccessibleChannelWhere({
        organizationId, teamId, userId: actorContext.actor.actorId,
        includeAllOrgChannels: false, isOrganizationAdmin: isAdminActor(actorContext),
      }) },
      select: { id: true, members: { select: { userId: true } }, agentBindings: { select: { agentId: true } } },
    })
    if (!channel) {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
      return reply
    }
    const supervised = [...await readSupervisedMemberIds(prisma, {
      organizationId, teamId, userIds: channel.members.map((member) => member.userId),
    })]
    const readableBySupervisors = supervised.length > 0 && await prisma.channel.count({ where: {
      id: channel.id,
      OR: supervised.map((memberUserId) =>
        buildSupervisedConversationChannelWhere({ organizationId, teamId, memberUserId })),
    } }) > 0
    // Whether an agent here follows guidance the team's admins wrote for the
    // caller: that it exists, never what it says.
    const own = await readMemberRunRules(prisma, { organizationId, teamId, userId: actorContext.actor.actorId })
    const guidanceForYou = channel.agentBindings.some((binding) => applicableGuidance({
      agentId: binding.agentId, memberLines: own.rules.guidance,
      supervisedLines: own.supervisedLines, supervised: own.supervision !== null,
    }).length > 0)
    return createApiResponse(ChannelSupervisionSchema.parse({ readableBySupervisors, guidanceForYou }))
  })
}
