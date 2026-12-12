import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext } from '@nessie/runtime'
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
  changeMemberSupervisionInTransaction,
  findSupervisedConversation,
  listSupervisedConversations,
  listSupervisedMemories,
  readMemberRunRules,
  readMemberSupervision,
  readSupervisedMemberIds,
  supervisorHeldFrom,
} from '@nessie/team-admin'
import { z } from 'zod'

import { ListThreadMessagesQuerySchema, ThreadMessageRecordSchema, toAttachmentRecord } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { AgentMemoriesDeps } from '../services/agent-memories.js'
import { listThreadMessages } from '../services/message-read-model.js'
import { listSupervisedRememberedMemories } from '../services/supervised-remembered-memories.js'
import { sendAttachmentDownload } from './uploads.js'
import type { SupervisionStandingDeps } from '../services/member-supervision.js'
import { sendMemberManagementError } from './member-management-errors.js'
import { createMemberStanding, MEMBER_CHANGE_REFUSALS } from './member-standing.js'
import type { RouteDeps } from './types.js'

/**
 * A supervised member (docs/standards/member-supervision.md).
 *
 * - `GET|PUT /api/v1/identity/people/:userId/supervision`: the mark in the selected team.
 *   A team admin marks or unmarks an ordinary member — never themselves,
 *   never an owner or admin — and every change is audited in the same
 *   transaction as the write.
 * - `GET /api/v1/identity/people/:userId/supervision/conversations`, `…/:threadId/messages`
 *   and `…/memories`: the supervisors' read. The reader must be one of the
 *   team's admins, the member an ordinary member supervised in the team, and
 *   the conversation one the supervisors' arm reaches. These routes are the
 *   arm's only callers, so the ordinary conversation list never mixes them in.
 *   They read; nothing here writes to a conversation, and the reader gets no
 *   membership, presence or authority in it.
 * - `GET /api/v1/identity/channels/:channelId/supervision`: whether the room the caller is
 *   in is readable by its team's supervisors, which is what draws the notice.
 */

type MemberSupervisionRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'uoaAssuranceResolver'>
  & Partial<Pick<RouteDeps, 'personDisplays' | 'fileService'>>
  & { memories?: Pick<AgentMemoriesDeps, 'client' | 'connection'> }

const UserParamsSchema = z.object({ userId: z.string().uuid() })
const ThreadParamsSchema = UserParamsSchema.extend({ threadId: z.string().uuid() })
const AttachmentParamsSchema = ThreadParamsSchema.extend({ attachmentId: z.string().uuid() })
const MessageParamsSchema = ThreadParamsSchema.extend({ messageId: z.string().uuid() })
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

  app.get('/api/v1/identity/people/:userId/supervision', async (request, reply) => {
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

  app.put('/api/v1/identity/people/:userId/supervision', async (request, reply) => {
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
    // Who and when: the audit row is part of the change, so a failed audit
    // rolls the change back rather than leaving an unrecorded mark. The same
    // change a supervised invitation makes when its person joins.
    const entry = await prisma.$transaction((tx) => changeMemberSupervisionInTransaction(tx, {
      target,
      supervised: body.supervised,
      ageBand: body.ageBand ?? null,
      author: {
        userId: actorContext.actor.actorId,
        requestId: actorContext.actionContext.requestId,
        ipAddress: request.ip ?? null,
        userAgent: request.headers['user-agent'] ?? null,
      },
    }))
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

  app.get('/api/v1/identity/people/:userId/supervision/conversations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = userParams(request.params, reply)
    if (!params) return reply
    const scope = await supervisedScope(request, reply, actorContext, params.userId)
    if (!scope) return reply
    return createApiResponse(SupervisedConversationListSchema.parse(await listSupervisedConversations(prisma, scope)))
  })

  app.get('/api/v1/identity/people/:userId/supervision/conversations/:threadId/messages', async (request, reply) => {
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
      // What the member just said waits until its judgement has run.
      heldFrom: await supervisorHeldFrom(prisma, { threadId: conversation.threadId, memberUserId: scope.memberUserId }),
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

  /**
   * Files of a message the supervisors' read returns: the same arm and the
   * same window (from when the room held an agent, up to what still waits for
   * its judgement), never a file of another conversation or one removed. The
   * generic attachment checks (`canAccessAttachment`, `canAccessMessageAttachment`)
   * are not widened: the arm stays out of every ordinary predicate.
   */
  const readableMessageOf = async (
    request: Parameters<typeof sendMemberManagementError>[0],
    reply: FastifyReply,
    params: { userId: string; threadId: string },
    messageId: string | null,
  ) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return null
    const scope = await supervisedScope(request, reply, actorContext, params.userId)
    if (!scope) return null
    const conversation = await findSupervisedConversation(prisma, scope, params.threadId)
    const heldFrom = conversation
      ? await supervisorHeldFrom(prisma, { threadId: conversation.threadId, memberUserId: scope.memberUserId })
      : null
    const message = conversation && messageId ? await prisma.message.findFirst({
      where: {
        id: messageId,
        threadId: conversation.threadId,
        deletedAt: null,
        createdAt: { gte: conversation.readableFrom, ...(heldFrom ? { lt: heldFrom } : {}) },
      },
      select: { id: true },
    }) : null
    return { actorContext, scope, messageId: message?.id ?? null }
  }

  app.get('/api/v1/identity/people/:userId/supervision/conversations/:threadId/messages/:messageId/attachments',
    async (request, reply) => {
      const params = parseInput(MessageParamsSchema, request.params, reply)
      if (!params) return reply
      const found = await readableMessageOf(request, reply, params, params.messageId)
      if (!found) return reply
      if (!found.messageId) {
        sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
        return reply
      }
      const attachments = await prisma.attachment.findMany({
        where: { messageId: found.messageId, organizationId: found.scope.organizationId, removedAt: null },
        orderBy: { createdAt: 'asc' },
      })
      return createApiResponse(attachments.map(toAttachmentRecord))
    })

  const supervisedAttachment = async (
    request: Parameters<typeof sendMemberManagementError>[0],
    reply: FastifyReply,
  ) => {
    const params = parseInput(AttachmentParamsSchema, request.params, reply)
    if (!params) return null
    const attachment = await prisma.attachment.findFirst({
      where: { id: params.attachmentId, removedAt: null },
      select: { id: true, messageId: true, organizationId: true },
    })
    const found = await readableMessageOf(request, reply, params, attachment?.messageId ?? null)
    if (!found) return null
    if (!attachment || !found.messageId || attachment.organizationId !== found.scope.organizationId
      || !deps.fileService) {
      sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
      return null
    }
    return { actorContext: found.actorContext, attachmentId: attachment.id, fileService: deps.fileService }
  }

  app.get('/api/v1/identity/people/:userId/supervision/conversations/:threadId/attachments/:attachmentId',
    async (request, reply) => {
      const startedAt = Date.now()
      const found = await supervisedAttachment(request, reply)
      if (!found) return reply
      const download = await found.fileService.openDownload(
        found.attachmentId, found.actorContext.tenant.organizationId)
      if (!download) {
        sendApiError(reply, 404, 'ATTACHMENT_BYTES_MISSING', 'Attachment bytes not found')
        return reply
      }
      return sendAttachmentDownload(request, reply, download, {
        attribution: attributionFromActorContext(found.actorContext),
        prisma,
        source: 'api.supervision.attachments',
        startedAt,
      })
    })

  app.get('/api/v1/identity/people/:userId/supervision/conversations/:threadId/attachments/:attachmentId/thumbnail',
    async (request, reply) => {
      const startedAt = Date.now()
      const found = await supervisedAttachment(request, reply)
      if (!found) return reply
      const opened = await found.fileService.openThumbnailStream(
        found.attachmentId, found.actorContext.tenant.organizationId)
      if (!opened) {
        sendApiError(reply, 404, 'THUMBNAIL_NOT_FOUND', 'Attachment has no thumbnail')
        return reply
      }
      return sendAttachmentDownload(request, reply, { kind: 'stream', ...opened }, {
        attribution: attributionFromActorContext(found.actorContext),
        prisma,
        source: 'api.supervision.attachments.thumbnail',
        startedAt,
      })
    })

  app.get('/api/v1/identity/people/:userId/supervision/memories', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = userParams(request.params, reply)
    if (!params) return reply
    const scope = await supervisedScope(request, reply, actorContext, params.userId)
    if (!scope) return reply
    const [own, remembered] = await Promise.all([
      listSupervisedMemories(prisma, scope),
      deps.memories
        ? listSupervisedRememberedMemories({ ...deps.memories, prisma }, actorContext, scope)
        : Promise.resolve({ items: [], memoryService: 'not_configured' as const }),
    ])
    return createApiResponse(SupervisedMemoryListSchema.parse({
      items: [...own.items, ...remembered.items],
      truncated: own.truncated,
      memoryService: remembered.memoryService,
    }))
  })

  app.get('/api/v1/identity/channels/:channelId/supervision', async (request, reply) => {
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
