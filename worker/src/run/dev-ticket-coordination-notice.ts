import { publicThreadUrl, type DevT3Client } from '@nessie/mcp-manage'
import { digest } from './dev-ticket-workspace.js'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import { createApprovalRequestOnce, mayReviewTicketDecision } from '@nessie/team-admin'
import { APPROVAL_ACTIONS, HumanAuthorizationOriginSchema, redactDetectedSecrets, UiLanguageSchema } from '@nessie/schemas'
import { createApprovalUserAlerts, listOpenUoaSignIns, preparePrivateTicketOwnerGrant,
  type HumanAuthorityAdmission, type PgRealtimeTransport } from '@nessie/runtime'
import { openApprovalCard } from './approval-card.js'
import { DelegationReadDenied } from './delegation/records.js'
import { ticketDecisionActor } from './dev-ticket-specialists.js'
import { childNoticePrefix, coordinationScope, lockedCoordination, validateCoordinator,
  type CoordinationRow } from './dev-ticket-coordination.js'
import type { TicketWriter } from './dev-ticket-writer.js'
import type { WorkspaceReader } from './dev-ticket-workspace.js'

type CardItem = Pick<CoordinationRow, 'id' | 'approvalId' | 'verdict' | 'status' | 'runId'>
export type DecisionCardState = { delivered: boolean; approvalStatus: string }

export async function decisionCardStates(prisma: PrismaClient, writer: TicketWriter,
  items: CardItem[]): Promise<Map<string, DecisionCardState>> {
  const scope = coordinationScope(writer)
  const approvalIds = items.flatMap(i => i.approvalId ? [i.approvalId] : [])
  const cards = approvalIds.length ? await prisma.approvalRequest.findMany({ where: {
    id: { in: approvalIds },
    organizationId: scope.organizationId, teamId: scope.teamId, projectId: scope.projectId,
    taskId: writer.taskId, action: APPROVAL_ACTIONS.ticketCodingDecision,
  }, select: { id: true, status: true, context: true, requiredApproverUserId: true, userAlerts: { where: {
    organizationId: scope.organizationId, messageId: { not: null },
  }, select: { userId: true } } } }) : []
  // A previous owner's receipt is historical evidence only. It cannot clear
  // the pending signal for the person who now owns this product decision.
  const liveScope = new Set(items.filter(i => i.verdict === 'scope' && i.status === 'human'
    && i.runId === writer.lastRunId).map(i => i.id))
  const work = liveScope.size ? await prisma.agentTicketWork.findFirst({ where: {
    id: writer.workId, organizationId: writer.organizationId, projectId: writer.projectId, taskId: writer.taskId,
    status: 'active', endedAt: null,
  }, select: { startedByUserId: true, task: { select: { ownerUserId: true } } } }) : null
  const owner = work?.task.ownerUserId ?? work?.startedByUserId
  const states = new Map<string, DecisionCardState>()
  for (const card of cards) {
    const id = z.object({ itemId: z.string() }).safeParse(card.context).data?.itemId
    if (!id || !items.some(i => i.id === id && i.approvalId === card.id)) continue
    if (liveScope.has(id) && (!owner || card.requiredApproverUserId !== owner)) continue
    states.set(id, {
      delivered: card.userAlerts.some(a => a.userId === card.requiredApproverUserId),
      approvalStatus: card.status,
    })
  }
  return states
}

export async function missingPrivateNotice(prisma: PrismaClient, writer: TicketWriter) {
  const pending = await prisma.devTicketCoordination.findMany({ where: {
    ...coordinationScope(writer), kind: 'question', status: 'human', runId: writer.lastRunId,
  }, select: { id: true, approvalId: true, verdict: true, status: true, runId: true } })
  const states = await decisionCardStates(prisma, writer, pending)
  return pending.some(item => !states.get(item.id)?.delivered)
}

const decisionNotice = {
  'en-GB': 'Open the linked T3 Code session to review the pending decision.',
  'en-US': 'Open the linked T3 Code session to review the pending decision.',
  cs: 'Otevřete propojenou relaci T3 Code a zkontrolujte čekající rozhodnutí.',
  de: 'Öffnen Sie die verknüpfte T3-Code-Sitzung, um die ausstehende Entscheidung zu prüfen.',
  es: 'Abre la sesión vinculada de T3 Code para revisar la decisión pendiente.',
  fr: 'Ouvrez la session T3 Code associée pour examiner la décision en attente.',
  it: 'Apri la sessione T3 Code collegata per esaminare la decisione in sospeso.',
}

type NoticeDeps = { prisma: PrismaClient; realtimeTransport?: PgRealtimeTransport; childApproval: boolean;
  humanAuthority?: HumanAuthorityAdmission }

// T3's hosted route opens in its own clients without enabling Nessie's personal
// session feed. T3 IDs may contain literal percent escapes, so encode each once.
const hostedSegment = (id: string) => encodeURIComponent(id)
  .replace(/[.!~*'()]/gu, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())

async function cardTarget(prisma: PrismaClient, link: DevThreadLink, writer: TicketWriter, client?: DevT3Client) {
  const url = publicThreadUrl(link.openUrl ?? undefined)
  if (url?.startsWith('https://') && url.length <= 2048) return url.replaceAll('(', '%28').replaceAll(')', '%29')
  if (!link.threadId || ['.', '..'].includes(link.threadId)) return null
  const env = await prisma.devEnvironment.findFirstOrThrow({ where: { id: link.environmentId,
    organizationId: writer.organizationId, teamId: writer.teamId, machineId: writer.machineId,
    instanceId: writer.intent.instanceId }, select: { remoteEnvironmentId: true } })
  const environment = env.remoteEnvironmentId ?? (await client?.environment().catch(() => null))?.environmentId
  if (!environment || ['.', '..'].includes(environment)) return null
  const hosted = 'https://app.t3.codes/threads/' + hostedSegment(environment) + '/' + hostedSegment(link.threadId)
  return hosted.length <= 2048 ? hosted : null
}

/** The protected question remains in T3. The durable card asks only the current eligible person to act there. */
export async function notifyTicketDecisions(deps: NoticeDeps, writer: TicketWriter, prior: DevThreadLink,
  session: CoordinationRow, routes: WorkspaceReader, client?: DevT3Client) {
  const { prisma } = deps
  if (session.status !== 'open') return
  const scope = coordinationScope(writer)
  const pending = { ...scope, kind: 'question', status: 'human', runId: writer.lastRunId }
  const grouped = { key: { startsWith: childNoticePrefix } }
  const child = deps.childApproval ? await prisma.devTicketCoordination.findFirst({
    where: { ...pending, ...grouped },
  }) : null
  const items = await prisma.devTicketCoordination.findMany({
    where: { ...pending, NOT: grouped }, take: child ? 7 : 8,
    orderBy: { createdAt: 'asc' },
  })
  if (child) items.unshift(child)
  if (!items.length) return
  const link = await prisma.devThreadLink.findFirstOrThrow({ where: {
    id: writer.id, teamId: writer.teamId, organizationId: writer.organizationId, projectId: writer.projectId,
    taskId: writer.taskId, threadId: writer.sessionId, agentId: prior.agentId, environmentId: prior.environmentId,
    credentialDigest: prior.credentialDigest, turnKey: prior.turnKey,
  } })
  const work = await validateCoordinator(prisma, session, link)
  const target = await cardTarget(prisma, link, writer, client)
  const original = HumanAuthorizationOriginSchema.safeParse(work.ownerOrigin).data
  const notify = async (item: CoordinationRow) => {
    const scopeDecision = item.verdict === 'scope'
    const connection = scopeDecision ? null : await prisma.mcpServerInstance.findFirstOrThrow({ where: {
      id: writer.intent.instanceId, organizationId: writer.organizationId, scopeType: 'user',
    }, select: { installedBy: true } })
    const userId = scopeDecision ? work.task.ownerUserId ?? work.startedByUserId : connection?.installedBy
    if (!userId) return
    if (item.approvalId && await prisma.userAlert.count({ where: { organizationId: writer.organizationId,
      approvalRequestId: item.approvalId, userId, messageId: { not: null } } })) return
    const recipient = { organizationId: writer.organizationId, teamId: writer.teamId, userId }
    // A different product owner needs their own open sign-in on this team.
    // This selects a candidate only. Live admission and board access still decide.
    const admit = async (origin: typeof original) => ({
      origin, actor: await ticketDecisionActor(prisma, session, work, userId, deps.humanAuthority, {
        projectDecision: scopeDecision, recipientOrigin: origin,
      }),
    })
    const admitRecipient = async () => {
      if (original?.userId === userId) return admit(original)
      if (!scopeDecision) {
        const machine = await prisma.executor.findFirst({ where: {
          id: writer.machineId, organizationId: writer.organizationId, pairingOwnerUserId: userId, removedAt: null,
        }, select: { pairingUoaIdentity: true } })
        return admit(HumanAuthorizationOriginSchema.safeParse({
          ...recipient, uoaIdentity: machine?.pairingUoaIdentity
        }).data)
      }
      const proofs = await listOpenUoaSignIns(prisma, recipient)
      if (!proofs.length) return admit(undefined) // Only an unbound installation accepts this.
      for (const uoaIdentity of proofs) {
        try {
          return await admit(HumanAuthorizationOriginSchema.parse({ ...recipient, uoaIdentity }))
        } catch (error) {
          if (!(error instanceof DelegationReadDenied)) throw error
        }
      }
      throw new DelegationReadDenied('No eligible ticket owner sign-in.')
    }
    const { actor, origin } = await admitRecipient()
    const person = await prisma.user.findUniqueOrThrow({ where: { id: userId },
      select: { uoaSub: true, preferences: true } })
    const prefs = person.preferences
    const locale = !person.uoaSub && prefs && typeof prefs === 'object' && !Array.isArray(prefs)
      ? UiLanguageSchema.safeParse(prefs['language']).data : undefined
    const attach = async (tx: Prisma.TransactionClient, approvalId: string) => {
      await lockedCoordination(tx, writer, link, routes)
      if (scopeDecision) {
        const current = await validateCoordinator(tx, session, link)
        if ((current.task.ownerUserId ?? current.startedByUserId) !== userId) throw new Error('Ticket owner changed.')
      }
      if (!await mayReviewTicketDecision(tx, actor, writer.projectId, scopeDecision)) {
        throw new Error('The named person is no longer eligible for this decision.')
      }
      const pinned = await tx.devTicketCoordination.updateMany({ where: { ...scope, id: item.id,
        status: 'human', verdict: item.verdict, runId: writer.lastRunId }, data: { approvalId } })
      if (!pinned.count) throw new Error('The protected request is no longer pending.')
    }
    const approvalId = randomUUID()
    const { approval } = await createApprovalRequestOnce(prisma, {
      id: approvalId, lockKey: 'ticket-coding-decisions:' + writer.teamId + ':' + link.agentId,
      actorContext: { ...actor, actor: { actorType: 'agent', actorId: link.agentId, roles: [] } },
      requester: { agentId: link.agentId }, requiredApproverUserId: userId,
      action: APPROVAL_ACTIONS.ticketCodingDecision, reason: decisionNotice[locale ?? 'en-GB'],
      taskId: writer.taskId, projectId: writer.projectId, teamId: writer.teamId, channelId: null,
      context: { sessionId: link.id, itemId: item.id, kind: item.verdict,
        ...(target ? { openUrl: target } : {}) },
      findExisting: async tx => {
        const priorCard = await tx.approvalRequest.findFirst({ where: {
          teamId: writer.teamId, taskId: writer.taskId, projectId: writer.projectId,
          action: APPROVAL_ACTIONS.ticketCodingDecision,
          organizationId: writer.organizationId, requiredApproverUserId: userId,
          // A new verdict needs its own notice even when the recipient is unchanged.
          context: { path: ['itemId'], equals: item.id },
          AND: [{ context: { path: ['kind'], equals: item.verdict ?? 'unknown' } }],
        } })
        // On reassignment back to a prior owner, restore even a closed receipt.
        // Only a pending card can reach delivery below.
        if (priorCard) await attach(tx, priorCard.id)
        return priorCard
      },
      matches: () => false,
      prepare: tx => attach(tx, approvalId),
    })
    if (approval.status !== 'pending') return
    await createApprovalUserAlerts(prisma, { approvalId: approval.id, requiredApproverUserId: userId,
      actorAgentId: link.agentId, organizationId: writer.organizationId })
    if (!deps.realtimeTransport || !target && item.key.startsWith(childNoticePrefix)) return
    const ownerGrant = deps.humanAuthority && origin?.userId === userId && origin.uoaIdentity
      ? (await preparePrivateTicketOwnerGrant(deps.humanAuthority, { ownerUserId: userId, origin })).grant : undefined
    // Keep question text off the approval record, ticket, alerts and logs. Only the private card
    // can quote a known scope or cost question. Never copy a secret, command or pre-filled answer.
    let content = approval.reason
    if (client && link.threadId && item.requestId && item.questionDigest
      && (scopeDecision || item.verdict === 'spend')) {
      const question = await client.readQuestion(link.threadId, item.requestId).catch(() => null)
      if (question && digest(question) === item.questionDigest
        && question.questions.every(q => q.initialAnswer === undefined)) {
        const quote = question.questions.map(q => q.question).join('\n').slice(0, 1800)
        if (redactDetectedSecrets(quote) === quote) {
          content += '\n\n' + quote.split('\n').map(line => '    ' + line).join('\n')
        }
      }
    }
    if (target) content += '\n\n[T3 Code](' + target + ')'
    await openApprovalCard({ prisma, realtimeTransport: deps.realtimeTransport }, {
      organizationId: writer.organizationId, teamId: writer.teamId, agentId: link.agentId,
      originChannelId: work.thread.channelId, originThreadId: work.threadId,
      originSystemChannelType: work.thread.channel.systemChannelType,
      approverUserIds: [userId], content, privateCopyOnly: true, ownerGrant,
      gate: { action: APPROVAL_ACTIONS.toolInvoke, approvalId: approval.id, status: 'pending' },
    })
  }
  for (const item of items) {
    try {
      await notify(item)
    } catch (error) {
      // No receipt means privateCardDelivered stays false and the hint stays due.
      // One unavailable recipient must not suppress the next person's notice.
      console.warn('[worker.dev-thread] private notice pending', { linkId: link.id, itemId: item.id,
        errorName: error instanceof DelegationReadDenied ? 'DelegationReadDenied'
          : error instanceof Error ? error.name : 'unknown' })
    }
  }
}
