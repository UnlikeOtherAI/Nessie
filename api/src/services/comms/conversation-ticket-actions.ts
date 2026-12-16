import {
  CommsTicketDraftSchema,
  TaskRecordSchema,
  type AuthorizedActionContext,
  type CommsTicketDraft,
  type CommsTicketDraftInput,
  type CreateCommsConversationTicket,
  type TaskEventOrigin,
  type SupportReport,
  type TaskRecord,
} from '@nessie/schemas'

import { canActorEditProjectBoards, handleSupportReport, SupportUnavailable } from '@nessie/team-admin'
import { loadCommsConversationAccess } from './access.js'
import { CommsTicketError } from './conversation-ticket-context.js'
import type { RouteDeps } from '../../routes/types.js'
import { getTask } from '../tasks.js'
import { createContactServiceDeps } from './contacts/deps.js'
import { draftConversationTicket } from './conversation-ticket-draft.js'
import { createConversationTicket } from './conversation-tickets.js'
import { deepCrmConnectionFor } from './customer-provider-resolution.js'

type Logger = Parameters<typeof draftConversationTicket>[0]['logger']

/**
 * Draft and create a ticket from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md), for the person acting. One
 * place for the browser routes and the paired MCP tools, so a program's ticket
 * is drafted, linked and narrowed by exactly what a person's is: the projects
 * they may reach, the parent they may read, their own roster.
 */
export const createConversationTicketActions = (deps: RouteDeps, logger: Logger) => {
  const { prisma } = deps
  const contacts = createContactServiceDeps({
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    personDisplays: deps.personDisplays,
    prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  })
  const readTask = async (actor: AuthorizedActionContext, taskId: string) => getTask(prisma, taskId,
    actor.tenant.organizationId, await deps.taskVisibilityFor(actor), actor.actor.actorId,
    actor.actionContext.uoaIdentity, deps.personDisplays)
  const embeddingFor = (actor: AuthorizedActionContext) => {
    const model = deps.sharedModelClient?.embeddingModel
    const uoaIdentity = actor.actionContext.uoaIdentity
    if (!model) return undefined
    return { model, ...(uoaIdentity ? { origin: { userId: actor.actor.actorId, uoaIdentity } } : {}) }
  }
  return {
    support: async (actor: AuthorizedActionContext, body: SupportReport, origin: TaskEventOrigin) => {
      try {
        return await handleSupportReport(prisma, {
          actor, origin, teamId: actor.tenant.teamId ?? '', admission: deps.humanAuthority,
          authorize: async (tx, projectId) => {
            const access = await loadCommsConversationAccess(tx, actor, body.conversationId)
            return Boolean(access?.permissions.canNote) && await canActorEditProjectBoards(tx, actor, projectId)
          },
        }, body)
      } catch (error) {
        if (error instanceof SupportUnavailable) throw new CommsTicketError(404, 'NOT_FOUND', error.message)
        throw error
      }
    },
    /** Writes nothing: the person reviews the draft and creates through `create`. */
    draft: async (actor: AuthorizedActionContext, conversationId: string,
      body: CommsTicketDraftInput): Promise<CommsTicketDraft> => CommsTicketDraftSchema.parse(
      await draftConversationTicket({
        prisma, contacts, config: deps.config.model, ledgerIdentity: deps.ledgerIdentity, logger,
      }, actor, conversationId, { ...body, accessibleProjectIds: await deps.listAccessibleProjectIds(actor) })),
    /** The linked ticket as its reader sees it, or null when they can no longer read it. */
    create: async (actor: AuthorizedActionContext, conversationId: string, body: CreateCommsConversationTicket,
      origin: TaskEventOrigin): Promise<TaskRecord | null> => {
      const { taskId } = await createConversationTicket({ prisma, fileService: deps.fileService }, actor,
        conversationId, body, {
          rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver },
          accessibleProjectIds: await deps.listAccessibleProjectIds(actor),
          parentReadable: async (parentId: string) => Boolean(await readTask(actor, parentId)),
          embedding: embeddingFor(actor),
          origin,
        })
      const task = await readTask(actor, taskId)
      return task ? TaskRecordSchema.parse(task) : null
    },
  }
}

export type ConversationTicketActions = ReturnType<typeof createConversationTicketActions>
