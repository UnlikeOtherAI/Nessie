import type { AgentDelegation, Prisma, PrismaClient } from '@prisma/client'
import { conversationDeliveryWhere, runHasCurrentStartOccurrence } from '@nessie/db'
import { originalHumanAuthorId, publishMessageEnvelope, type PgRealtimeTransport } from '@nessie/runtime'
import { AuthorizedActionContextSchema, parseChannelId, type UiLanguage } from '@nessie/schemas'
import { buildViewerThreadWhere, createSystemAuthoredMessage, createSystemAuthoredReply } from '@nessie/team-admin'
import { personUiLanguage } from '../person-ui-language.js'
import { resolveReplyRootMessageId } from '../execute/reply-placement.js'
import { assertDelegationLineageReadable, DelegationReadDenied, lockDelegationJob,
  type DelegationLineage } from './records.js'
import type { DelegationAuthorityDeps } from './specialist-authority.js'

type Db = Prisma.TransactionClient | PrismaClient

/** Only a human chat start can earn a return notification. Schedules and inner
 * assignments may have an effective user too. Never route by that alone. */
export const conversationReturn = async (db: Db, source: AgentDelegation) => {
  const userId = source.requestingUserId
  if (!userId || source.depth !== 1 || source.outcomeJobId) return null
  const root = await db.run.findFirst({
    where: { id: source.rootRunId, agentId: source.coordinatorAgentId, threadId: source.returnThreadId,
      delegationInvocationId: null, triggerDelivery: { is: conversationDeliveryWhere } },
    select: { id: true, principalUserId: true, replyRootMessageId: true, replyPlacement: true, triggerMessage: true,
      thread: { select: { channelId: true, emailConversation: { select: { id: true } },
        channel: { select: { dashboardId: true, systemChannelType: true } } } },
      agent: { select: { agentKind: true, visibility: true, name: true, deletedAt: true,
        ownerPrincipal: { select: { uoaSub: true } } } } },
  })
  // PA presence, private UOA agents, dashboards and transport-owned rooms
  // retain their dedicated placement and delivery grants.
  if (!root || root.principalUserId || root.agent.agentKind !== 'shared' || root.thread.channel.dashboardId
    || (root.agent.visibility === 'private' && root.agent.ownerPrincipal?.uoaSub) || root.thread.emailConversation
    || root.thread.channel.systemChannelType === 'agent_email'
    || root.thread.channel.systemChannelType === 'client_channel') return null
  const question = root.triggerMessage
  const actor = AuthorizedActionContextSchema.parse(source.actorContext)
  if (!actor.tenant.teamId || !question || question.deletedAt || question.threadId !== source.returnThreadId
    || root.agent.deletedAt
    || originalHumanAuthorId(question) !== userId || actor.actionContext.effectiveUserId !== userId
    || actor.tenant.organizationId !== source.organizationId || actor.tenant.channelId !== root.thread.channelId
    || actor.actionContext.threadId !== source.returnThreadId) throw new DelegationReadDenied('Invalid conversation return destination.')
  return {
    agentId: source.coordinatorAgentId, authorName: root.agent.name, channelId: root.thread.channelId,
    questionId: question.id, teamId: actor.tenant.teamId,
    organizationId: source.organizationId, threadId: source.returnThreadId, userId, rootRunId: root.id,
    rootMessageId: root.replyRootMessageId ?? resolveReplyRootMessageId(question, null, root.replyPlacement),
  }
}

export type ConversationReturn = NonNullable<Awaited<ReturnType<typeof conversationReturn>>>

/** Use the same viewer as assignment admission. A removed requester must not
 * receive even a recovery notice, and a stale reply anchor is never retargeted. */
export const assertReturnDestination = async (db: Db, source: AgentDelegation, target: ConversationReturn,
  deps: DelegationAuthorityDeps) => {
  if (!await runHasCurrentStartOccurrence(db, target.rootRunId)
    || !await db.message.count({ where: {
      id: target.questionId, deletedAt: null, threadId: target.threadId,
      thread: { channelId: target.channelId,
        ...buildViewerThreadWhere(target.userId, target.organizationId, target.teamId) },
    } })
    || (target.rootMessageId && !await db.message.count({ where: {
      id: target.rootMessageId, threadId: target.threadId, deletedAt: null,
    } }))) throw new DelegationReadDenied('Invalid conversation return destination.')
  await assertDelegationLineageReadable(db as PrismaClient, source, {
    basis: [{ scopeType: 'channel', scopeId: target.channelId }], privateSources: [],
  }, deps)
}

const unavailable: Record<UiLanguage, string> = {
  'en-GB': 'I can’t show the result because access changed. Check the source permissions and ask me again.',
  'en-US': 'I can’t show the result because access changed. Check the source permissions and ask me again.',
  cs: 'Výsledek nemůžu zobrazit, protože se změnil přístup. Zkontrolujte oprávnění ke zdrojům a zeptejte se znovu.',
  de: 'Ich kann das Ergebnis nicht anzeigen, weil sich die Zugriffsrechte geändert haben. Prüfe die Berechtigungen für die Quellen und frag mich noch einmal.',
  es: 'No puedo mostrar el resultado porque ha cambiado el acceso. Revisa los permisos de las fuentes y vuelve a preguntarme.',
  fr: 'Je ne peux pas afficher le résultat, car les droits d’accès ont changé. Vérifiez les autorisations des sources et reposez-moi la question.',
  it: 'Non posso mostrare il risultato perché i diritti di accesso sono cambiati. Controlla i permessi delle fonti e chiedimelo di nuovo.',
}

const interrupted: Record<UiLanguage, string> = {
  'en-GB': 'I couldn’t finish the work. Ask me to try again here.',
  'en-US': 'I couldn’t finish the work. Ask me to try again here.',
  cs: 'Práci se mi nepodařilo dokončit. Napište mi sem, že to mám zkusit znovu.',
  de: 'Ich konnte die Aufgabe nicht abschließen. Bitte mich hier um einen neuen Versuch.',
  es: 'No he podido terminar el trabajo. Pídeme aquí que lo intente de nuevo.',
  fr: 'Je n’ai pas pu terminer le travail. Demandez-moi ici de réessayer.',
  it: 'Non sono riuscito a finire il lavoro. Chiedimi qui di riprovare.',
}

export const returnAlreadySettled = async (tx: Db,
  target: Pick<ConversationReturn, 'rootRunId' | 'threadId' | 'agentId'>) =>
  Boolean(await tx.message.count({ where: {
    id: target.rootRunId, threadId: target.threadId, role: 'assistant', agentId: target.agentId,
  } }))

export type ReturnNotice = (transport?: PgRealtimeTransport) => Promise<void>

/** Called under the job lock. No evidence, model call, checkpoint, push or tool
 * execution is necessary to tell a still-authorised reader why work stopped. */
export const postUnavailableReturn = async (tx: Prisma.TransactionClient, target: ConversationReturn,
  reason: 'access' | 'interrupted' = 'access') => {
  const copy = reason === 'access' ? unavailable : interrupted
  const input = {
    id: target.rootRunId, agentId: target.agentId, threadId: target.threadId, role: 'assistant' as const,
    content: copy[await personUiLanguage(tx, target.userId)], followedByUserIds: [target.userId],
  }
  if (await returnAlreadySettled(tx, target)) return
  if (target.rootMessageId) await createSystemAuthoredReply(tx, {
    ...input, rootMessageId: target.rootMessageId, authorId: target.agentId,
  })
  else await createSystemAuthoredMessage(tx, input)
  return async (transport?: PgRealtimeTransport) => {
    if (!transport) return
    await publishMessageEnvelope(transport, [{ kind: 'channel', channelId: parseChannelId(target.channelId) }], {
      channelId: target.channelId, threadId: target.threadId, rootMessageId: target.rootMessageId, message: input,
    }, { idempotencyKey: `return-notice:${target.rootRunId}` })
      .catch(error => console.warn('[worker] Failed to announce return notice', error))
  }
}

/** A resumed coordinator still answers the first question. An assignment
 * running on that same principal has its own invocation and cannot answer it. */
export const loadConversationReturn = async (db: Db, run: {
  id: string; threadId: string; agentId: string; delegationRootRunId: string | null
  delegationInvocationId: string | null; continuationOfRunId: string | null
}) => {
  if (!run.delegationRootRunId || run.id === run.delegationRootRunId
    || run.delegationInvocationId || !run.continuationOfRunId) return null
  const source = await db.agentDelegation.findFirst({ where: {
    depth: 1, rootRunId: run.delegationRootRunId,
    coordinatorAgentId: run.agentId, returnThreadId: run.threadId, continuationRunId: { not: null },
  }, orderBy: { createdAt: 'asc' } })
  const target = source && await conversationReturn(db, source)
  return source && target ? { source, target } : null
}

export type PendingConversationReturn = NonNullable<Awaited<ReturnType<typeof loadConversationReturn>>>

/** Recheck inside the answer transaction. Never substitute a new session or
 * let a reply (including its background follow-up) outlive its reader. */
export const returnDisposition = async (tx: Prisma.TransactionClient,
  { source, target }: PendingConversationReturn,
  lineage: DelegationLineage | undefined, deps: DelegationAuthorityDeps,
): Promise<'silent' | 'unavailable' | 'answer'> => {
  await lockDelegationJob(tx, target.rootRunId)
  if (await returnAlreadySettled(tx, target)) return 'silent'
  try {
    await assertReturnDestination(tx, source, target, deps)
  } catch (error) {
    if (!(error instanceof DelegationReadDenied)) throw error
    return 'silent'
  }
  if (!lineage) return 'unavailable'
  try {
    await assertDelegationLineageReadable(tx as PrismaClient, source, lineage, deps)
    return 'answer'
  } catch (error) {
    if (!(error instanceof DelegationReadDenied)) throw error
    return 'unavailable'
  }
}
