import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { SupportReportSchema, TRIGGER_TICKET_DISPATCH_TOPIC,
  type AuthorizedActionContext, type SupportReport, type TaskEventOrigin } from '@nessie/schemas'
import { appendCommsConversationNote } from './comms-conversation-note.js'
import { createProjectTask } from './project-tasks.js'
import { updateProjectTask } from './project-task-update.js'
import { supportRoute, SupportUnavailable } from './support-triage-access.js'
import { requireSupportEvidence } from './support-triage-evidence.js'
import { lockTicketForWork } from './ticket-work-lock.js'

type Tx = Prisma.TransactionClient
type Intake = {
  actor: AuthorizedActionContext
  teamId: string
  origin: TaskEventOrigin
  admission?: HumanAuthorityAdmission
  authorize: (tx: Tx, projectId: string, endpointIds: string[]) => Promise<boolean>
}

const reportText = (report: SupportReport) => {
  const refs = [...new Set(report.evidence?.map(item => item.provider + ' ' + item.reference))]
  return [report.reason, refs.join(' · ')].filter(Boolean).join('\n\n')
}

/** One claim per inbound message across all clients, including retries with a new request id. */
export const handleSupportReport = async (prisma: PrismaClient, input: Intake, body: SupportReport) => {
  const report = SupportReportSchema.parse(body)
  const { actor, origin, teamId } = input
  const { organizationId } = actor.tenant
  const { conversationId, messageId, action } = report
  if (!teamId || actor.tenant.teamId !== teamId || (origin.kind !== 'agent' && origin.kind !== 'token')
    || actor.actor.actorType !== 'user'
    || (action !== 'compare' && !report.reason) || (action === 'create' && !report.title)
    || (action === 'attach') !== Boolean(report.taskId)) throw new SupportUnavailable()
  return prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'support:' + messageId}, 0))`)
    const message = await tx.commsMessage.findFirst({
      where: { id: messageId, conversationId, kind: 'inbound', providerDeletedAt: null,
        conversation: { organizationId, streams: { every: { stream: { endpoint: {
          organizationId, teamId, status: 'active', OR: [{ audience: 'team' }, { audience: null }],
        } } } } } },
      select: { stream: { select: { id: true, endpointId: true } },
        conversation: { select: { streams: { select: { stream: { select: { id: true, endpointId: true } } } } } } },
    })
    const stream = message?.stream
    if (!stream || !message?.conversation.streams.some(row => row.stream.id === stream.id)) {
      throw new SupportUnavailable()
    }
    const route = await supportRoute(tx, { organizationId, teamId, endpointId: stream.endpointId,
      admission: input.admission })
    const { projectId, boardId, triggerId } = route
    if (!await input.authorize(tx, projectId, message.conversation.streams.map(row => row.stream.endpointId))) {
      throw new SupportUnavailable()
    }
    const where = { organizationId, boardId, projectId, archivedAt: null, runId: null,
      clientConversations: { some: { reportMessageId: { not: null } } } }
    const existing = await tx.commsConversationTicket.findUnique({ where: { reportMessageId: messageId },
      select: { taskId: true, triage: true, conversationId: true, triggerId: true } })
    if (existing) {
      if (existing.conversationId !== conversationId || existing.triggerId !== triggerId
        || (existing.taskId && !await tx.task.count({ where: { ...where, id: existing.taskId } }))) {
        throw new SupportUnavailable()
      }
      return { taskId: existing.taskId, triage: existing.triage }
    }
    if (action !== 'dismiss') {
      // Serialize the decision to create, never the agent's symptom judgement.
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'support-board:' + boardId}, 0))`)
      if (action !== 'attach') {
        const candidates = await tx.task.findMany({
          where, take: 50, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          select: { id: true, title: true, purpose: true, status: true, updatedAt: true },
        })
        const count = await tx.task.count({ where })
        // A public version stamp, short enough for redacted tool output.
        const comparisonRevision = createHash('sha256')
          .update(JSON.stringify([teamId, boardId, messageId, count, candidates])).digest('hex').slice(0, 24)
        if (action === 'compare' || report.comparisonRevision !== comparisonRevision) {
          return { candidates, comparisonRevision }
        }
      }
      await requireSupportEvidence(tx, { organizationId, teamId, projectId, boardId }, report.evidence)
    } else if (report.evidence?.length) throw new SupportUnavailable()
    const agentId = origin.kind === 'agent' ? origin.agentId : null
    const createdByUserId = actor.actor.actorId
    const link = { organizationId, conversationId, reportMessageId: messageId, triggerId,
      fromMessageId: messageId, toMessageId: messageId, createdByUserId }
    if (action === 'dismiss') {
      const note = await appendCommsConversationNote(tx, { conversationId, body: 'Support — ' + report.reason,
        ...(agentId ? { authorAgentId: agentId } : { authorUserId: createdByUserId }) })
      await tx.commsConversationTicket.create({ data: { ...link, triage: 'dismissed', noteId: note.id } })
      return { taskId: null, triage: 'dismissed' }
    }
    const by = { organizationId, origin, agentId, unattended: Boolean(agentId) }
    let taskId = report.taskId
    if (!taskId) {
      const task = await createProjectTask(prisma, { ...by, actorContext: actor, createdByUserId, projectId, boardId,
        title: report.title!, purpose: report.reason!.slice(0, 400), detail: reportText(report) }, tx)
      if ('error' in task) throw new SupportUnavailable()
      taskId = task.id
    } else {
      await lockTicketForWork(tx, taskId)
      const current = await tx.task.findFirst({ where: { ...where, id: taskId }, select: { detail: true } })
      if (!current) throw new SupportUnavailable()
      const saved = await updateProjectTask(prisma, { ...by, taskId, actorId: createdByUserId,
        fields: { detail: [current.detail, reportText(report)].filter(Boolean).join('\n\n') } }, undefined, tx)
      if ('error' in saved) throw new SupportUnavailable()
      await tx.commsConversationTicket.updateMany({ where: { taskId, reportMessageId: { not: null } },
        data: { triage: 'pending' } })
    }
    const row = await tx.commsConversationTicket.create({ data: { ...link, taskId, triage: 'pending' } })
    // The dispatch job carries no source or customer fields. Its id resolves only to this committed report.
    await enqueueQueueJob(tx, { topic: TRIGGER_TICKET_DISPATCH_TOPIC,
      idempotencyKey: 'support:' + row.id, payload: { organizationId, supportReportId: row.id } })
    return { taskId, triage: 'pending' }
  })
}
