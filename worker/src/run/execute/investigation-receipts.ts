import { steeredMessageIdsOfRun } from '@nessie/db'
import { canReadAgentMailbox, resolveCommsActivityRoomAccess } from '@nessie/runtime'
import { InvestigationReceiptsSchema, type InvestigationReceipt, type RunExecuteJobPayload } from '@nessie/schemas'
import { buildViewerThreadWhere } from '@nessie/team-admin'
import { fileServiceFor } from '../file-service.js'
import type { LoopResumeState } from '../loop-resume.js'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import { WATERMARK_OVERLAP_MS, type ConversationWatermark } from './conversation-watermark.js'
import { assertInvestigationStillReadable, InvestigationUnavailableError } from './investigation-note.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { InvestigationCitation } from './conversation-types.js'

export const hasInvestigation = (context: RunContext): boolean => Boolean(context.investigationCitations?.length)

export class InvestigationReplayError extends InvestigationUnavailableError {
  constructor() { super('The selected evidence could not be verified for this run.') }
}

/** Do not copy titles, URLs, chart values or snippets into the checkpoint receipt. */
export const investigationReceipts = (citations: readonly InvestigationCitation[] = []): InvestigationReceipt[] => {
  const parsed = InvestigationReceiptsSchema.safeParse(citations.map(({ questionId, sourceMessageId, evidenceHash }) =>
    ({ questionId, sourceMessageId, evidenceHash })))
  if (!parsed.success) throw new InvestigationReplayError()
  return parsed.data
}

export const sameInvestigation = (a: InvestigationReceipt, b: InvestigationReceipt): boolean =>
  a.questionId === b.questionId && a.sourceMessageId === b.sourceMessageId && a.evidenceHash === b.evidenceHash

export const mergeInvestigationCitations = (
  context: RunContext, incoming: readonly (InvestigationCitation | undefined)[],
) => {
  const byQuestion = new Map((context.investigationCitations ?? []).map(c => [c.questionId, c]))
  for (const citation of incoming) {
    if (!citation) continue
    const previous = byQuestion.get(citation.questionId)
    if (previous && !sameInvestigation(previous, citation)) {
      throw new InvestigationReplayError()
    }
    byQuestion.set(citation.questionId, citation)
  }
  const merged = [...byQuestion.values()]
  investigationReceipts(merged)
  return merged
}

type InvestigationContext = {
  channel: Pick<RunContext['channel'], 'organizationId' | 'id'>
  run: Pick<RunContext['run'], 'threadId'>
  assertHumanAuthority?: RunContext['assertHumanAuthority']
}

/** The person's current room access, including rooms owned by a dashboard, endpoint or mailbox. */
const assertRoomReadable = async (
  deps: Pick<ExecutionDependencies, 'prisma'>, payload: Pick<RunExecuteJobPayload, 'actorContext'>, context: InvestigationContext,
) => {
  const sourceActor = payload.actorContext
  const userId = effectiveUserIdOfActor(sourceActor)
  const teamId = sourceActor.tenant.teamId
  const organizationId = context.channel.organizationId
  if (!userId || !teamId || organizationId !== sourceActor.tenant.organizationId) throw new InvestigationReplayError()
  const reader = { userId, teamId, organizationId, sourceActor, uoaIdentity: sourceActor.actionContext.uoaIdentity }
  const where = { id: context.run.threadId, channelId: context.channel.id }
  const room = await deps.prisma.thread.findFirst({
    where: { ...where, channel: { organizationId, deletedAt: null } },
    select: { channel: { select: { dashboardId: true, systemChannelType: true,
      agentMailbox: { select: { id: true } } } },
      emailConversation: { select: { mailboxId: true } } },
  })
  if (!room) throw new InvestigationReplayError()
  if (room.channel.dashboardId) {
    const { canReadDashboardConversation } = await import('@nessie/dashboard')
    const visible = await canReadDashboardConversation(deps.prisma, {
      ...reader, dashboardId: room.channel.dashboardId,
    })
    if (!visible) throw new InvestigationReplayError()
  } else if (room.channel.systemChannelType === 'client_channel') {
    const access = await resolveCommsActivityRoomAccess(deps.prisma, { ...reader, channelId: context.channel.id },
      (_db, scope) => resolveRunLiveEntitlements(deps.prisma, { ...scope, actorContext: sourceActor }))
    if (!access) throw new InvestigationReplayError()
  } else if (room.channel.systemChannelType !== 'agent_email'
    && !await deps.prisma.thread.count({
      where: { ...where, ...buildViewerThreadWhere(userId, organizationId, teamId) },
    })) {
    throw new InvestigationReplayError()
  }
  const mailboxId = room.emailConversation?.mailboxId ?? room.channel.agentMailbox?.id
  if (room.channel.systemChannelType === 'agent_email' && !mailboxId) throw new InvestigationReplayError()
  if (mailboxId && !await canReadAgentMailbox(deps.prisma, { ...reader, mailboxId }, { actorContext: sourceActor })) {
    throw new InvestigationReplayError()
  }
}

/** Rebuild citation text exclusively from the current authenticated question and its source. */
export const resolveInvestigationCitations = async (
  deps: Pick<ExecutionDependencies, 'prisma'>, payload: Pick<RunExecuteJobPayload, 'actorContext'>, context: InvestigationContext,
  receipts: readonly InvestigationReceipt[],
) => {
  if (!receipts.length) return []
  await context.assertHumanAuthority?.()
  await assertRoomReadable(deps, payload, context)
  const scope = { threadId: context.run.threadId, channelId: context.channel.id,
    organizationId: context.channel.organizationId,
    sourceActor: payload.actorContext, files: fileServiceFor(deps.prisma) }
  const citations: InvestigationCitation[] = []
  for (const receipt of receipts) citations.push(await assertInvestigationStillReadable(deps.prisma, receipt, scope))
  return citations
}

export const revalidateInvestigation = async (
  deps: ExecutionDependencies, payload: Pick<RunExecuteJobPayload, 'actorContext'>, context: RunContext,
  receipts: readonly InvestigationReceipt[] = context.investigationCitations ?? [],
) => {
  if (!receipts.length) return
  const before = context.investigationCitations ?? []
  const verified = await resolveInvestigationCitations(deps, payload, context, receipts)
  const current = context.investigationCitations ?? []
  if (current.length !== before.length || current.some((citation, i) => !sameInvestigation(citation, before[i]!))) {
    throw new InvestigationReplayError()
  }
  context.investigationCitations = verified
}

/** Compare the snapshot to the durable steering claims, even if setup can no longer see a selected question. */
export const restoreInvestigations = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  snapshot?: Pick<LoopResumeState, 'investigationReceipts' | 'conversationWatermark'>,
) => {
  const parsed = InvestigationReceiptsSchema.optional().safeParse(snapshot?.investigationReceipts)
  if (!parsed.success) throw new InvestigationReplayError()
  const receipts = parsed.data ?? []
  const expected = new Set(receipts.map(r => r.questionId))
  const inherited = context.inheritedInvestigationReceipts ?? []
  const steers = await steeredMessageIdsOfRun(deps.prisma, context.run.id, { requireIntactClaims: true })
  const ids = new Set([payload.messageId, ...steers])
  const questions = await deps.prisma.message.findMany({
    where: { threadId: context.run.threadId, id: { in: [...ids] }, deletedAt: null },
    select: { id: true, metadata: true, editedAt: true, createdAt: true },
  })
  // An old working view may already have compacted away the selection. Never infer its hash
  // from today's source or accept model-written links as proof of the original admission.
  if (questions.length !== ids.size || expected.size !== receipts.length
    || inherited.some(parent => !receipts.some(r => sameInvestigation(r, parent)))
    || receipts.some(r => !ids.has(r.questionId) && !inherited.some(parent => sameInvestigation(r, parent)))
    || questions.some(q => expected.has(q.id)
      ? q.id !== payload.messageId && !watermarkIncludes(snapshot?.conversationWatermark, q)
      : (q.metadata && typeof q.metadata === 'object' && 'investigation' in q.metadata) || (!parsed.data && q.editedAt))) {
    throw new InvestigationReplayError()
  }
  if (receipts.length) await revalidateInvestigation(deps, payload, context, receipts)
  else context.investigationCitations = []
}

function watermarkIncludes(mark: ConversationWatermark | null | undefined, question: { id: string; createdAt: Date }) {
  if (!mark || !Array.isArray(mark.read)) return false
  const age = Date.parse(mark.at) - question.createdAt.getTime()
  return age > WATERMARK_OVERLAP_MS || (age >= 0 && mark.read.some(row =>
    row?.id === question.id && Date.parse(row.at) === question.createdAt.getTime()))
}
