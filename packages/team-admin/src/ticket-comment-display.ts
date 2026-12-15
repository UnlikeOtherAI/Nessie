import type { PrismaClient } from '@prisma/client'
import type { TaskAttachmentRecord, TaskCommentRecord } from '@nessie/schemas'
import { readTicketActorDisplay, type TicketActorDisplay, type TicketPersonNames } from './ticket-actor-display.js'

type Viewer = { organizationId: string; teamId: string; viewerUserId: string | null; personNames: TicketPersonNames }

const removalAgentIds = (attachments: readonly TaskAttachmentRecord[]): string[] =>
  attachments.flatMap((file) => file.removed?.byAgentId ? [file.removed.byAgentId] : [])

const attachmentDisplay = (
  file: TaskAttachmentRecord, actors: ReadonlyMap<string, TicketActorDisplay>,
): TaskAttachmentRecord => {
  const actor = file.removed?.byAgentId ? actors.get(file.removed.byAgentId) : undefined
  if (!file.removed || !actor || actor.kind === 'agent') return file
  return { ...file, removed: { ...file.removed, byAgentId: null, reason: null,
    byUserId: actor.kind === 'delegated' ? actor.owner.userId : null,
    ...(actor.kind === 'delegated' ? { delegatedOwner: actor.owner } : {}),
  } }
}

/** Presentation only: never changes persisted author or removal audit lineage. */
export const projectTicketAttachments = async (
  prisma: PrismaClient, attachments: readonly TaskAttachmentRecord[], input: Viewer,
): Promise<TaskAttachmentRecord[]> => {
  const actors = await readTicketActorDisplay(prisma, { ...input, agentIds: removalAgentIds(attachments) })
  return attachments.map((file) => attachmentDisplay(file, actors))
}

export const projectTicketComments = async (
  prisma: PrismaClient, comments: readonly TaskCommentRecord[], input: Viewer,
): Promise<TaskCommentRecord[]> => {
  const actors = await readTicketActorDisplay(prisma, { ...input,
    agentIds: comments.flatMap((comment) => [
      ...(comment.author.kind === 'agent' ? [comment.author.agentId] : []),
      ...removalAgentIds(comment.attachments),
    ]),
  })
  return comments.map((comment) => {
    const actor = comment.author.kind === 'agent' ? actors.get(comment.author.agentId) : undefined
    return { ...comment,
      ...(actor && actor.kind !== 'agent' ? {
        author: actor.kind === 'delegated'
          ? { kind: 'delegated' as const, owner: actor.owner } : { kind: 'unavailable' as const },
        viewerCanEdit: false, viewerCanDelete: false,
      } : {}),
      attachments: comment.attachments.map((file) => attachmentDisplay(file, actors)),
    }
  })
}
