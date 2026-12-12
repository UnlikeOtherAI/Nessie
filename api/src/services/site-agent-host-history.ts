import { requireSiteOccurrence } from './site-agent-occurrence.js'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Prisma, type PrismaClient } from '@prisma/client'
import { SiteAgentHostResourceReferenceSchema } from '@nessie/schemas'
import type { AuthorizedActionContext, SiteAgentChatInput } from '@nessie/schemas'
import { loadSiteAgentAuthority, SiteAgentError } from './site-agent-authority.js'
import { answerSiteAgent, type SiteAgentChatDeps } from './site-agent-chat.js'

type StoredHostRound = {
  id: string
  roundIndex: number
  inputDigest: string
  status: string
  reply: string
  actionDigest: string | null
  actionName: string | null
  cards: unknown
  actionClaimedAt: string | null
  createdAt: string
}

const parseHostRounds = (value: unknown): StoredHostRound[] => {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is StoredHostRound =>
    Boolean(item && typeof item === 'object'
      && typeof (item as Record<string, unknown>).id === 'string'
      && typeof (item as Record<string, unknown>).roundIndex === 'number'))
}

const HostCards = z.array(SiteAgentHostResourceReferenceSchema).min(1).max(4)
type Deps = SiteAgentChatDeps
type Tx = Prisma.TransactionClient
type Scope = { installationId: string; externalSubjectRef: string }
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const conflict = (): never => { throw new SiteAgentError('SITE_AGENT_PAGE_CHANGED', 'Open the conversation again before continuing.') }
const cutoff = () => new Date(Date.now() - 120_000)
const scopeFor = async (deps: Deps, actor: AuthorizedActionContext): Promise<Scope> => {
  const authority = await loadSiteAgentAuthority({ ...deps, actor })
  if (!authority.scope.externalSubjectRef || !actor.actionContext.siteAgentHost) {
    throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'Use the authenticated product conversation.')
  }
  return { installationId: authority.installation.id, externalSubjectRef: authority.scope.externalSubjectRef }
}
const ownedConversation = async (tx: Tx, scope: Scope, id: string) => {
  const found = await tx.siteAgentHostConversation.findFirst({ where: { ...scope, id } })
  if (!found) return conflict()
  await tx.$queryRaw`SELECT id FROM site_agent_host_conversations WHERE id = ${id}::uuid FOR UPDATE`
  return (await tx.siteAgentHostConversation.findFirst({ where: { ...scope, id } })) ?? conflict()
}
const recover = async (tx: Tx, conversationId: string) => {
  await tx.siteAgentHostTurn.updateMany({ where: { conversationId, status: 'running',
    updatedAt: { lt: cutoff() } }, data: { status: 'interrupted' } })
}
const summary = (row: { id: string; title: string; updatedAt: Date;
  activityVersion: number; readVersion: number }) => ({
  id: row.id, title: row.title, updatedAt: row.updatedAt.toISOString(),
  activityVersion: row.activityVersion, readVersion: row.readVersion,
})
const pageOfMessages = async (prisma: Pick<PrismaClient, 'siteAgentHostTurn'>, conversationId: string,
  beforeTurnId?: string) => {
  const before = beforeTurnId ? await prisma.siteAgentHostTurn.findFirst({
    where: { id: beforeTurnId, conversationId },
  }) : null
  if (beforeTurnId && !before) return conflict()
  const turns = await prisma.siteAgentHostTurn.findMany({ where: { conversationId,
    ...(before ? { OR: [{ createdAt: { lt: before.createdAt } },
      { createdAt: before.createdAt, id: { lt: before.id } }] } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 6 })
  const selected = turns.slice(0,5)
  return {
    messages: [...selected].reverse().flatMap((turn) => [
      { role: 'user' as const, content: turn.userText },
      ...parseHostRounds(turn.rounds)
        .sort((a, b) => a.roundIndex - b.roundIndex)
        .filter((round) => round.status === 'ready' && (round.reply || HostCards.safeParse(round.cards).success))
        .map((round) => {
          const cards = HostCards.safeParse(round.cards)
          return { role: 'assistant' as const, content: round.reply, ...(cards.success ? { cards: cards.data } : {}) }
        }),
    ]),
    nextCursor: turns.length > 5 ? selected.at(-1)!.id : null,
    runningInstance: selected[0]?.status === 'running' ? selected[0].instanceId : null,
    interrupted: selected[0]?.status === 'interrupted',
  }
}
const transcript = async (prisma: Pick<PrismaClient, 'siteAgentHostTurn'>, conversationId: string) => {
  const page = await pageOfMessages(prisma, conversationId)
  const messages = page.messages.filter((message) => message.content.trim()).map(({role,content}) => ({role,content}))
  let goal = messages.length - 1
  while (goal > 0 && messages[goal]?.role !== 'user') goal -= 1
  const current = messages.slice(goal)
  if (current.length >= 20) return [current[0]!, ...current.slice(-19)]
  return [...messages.slice(Math.max(0, goal - (20 - current.length)),goal), ...current]
}
const Cursor = z.object({ updatedAt: z.string().datetime(), id: z.string().uuid() }).strict()
export const listHostConversations = async (deps: Deps, actor: AuthorizedActionContext,
  input: { cursor?: string } = {}) => {
  const scope = await scopeFor(deps, actor)
  let cursor: z.infer<typeof Cursor> | undefined
  if (input.cursor) {
    try { cursor = Cursor.parse(JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8'))) }
    catch { return conflict() }
  }
  const rows = await deps.prisma.siteAgentHostConversation.findMany({
    where: { ...scope, ...(cursor ? { OR: [{ updatedAt: { lt: new Date(cursor.updatedAt) } },
      { updatedAt: new Date(cursor.updatedAt), id: { lt: cursor.id } }] } : {}) },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 51,
  })
  const conversations = rows.slice(0,50)
  const last = conversations.at(-1)
  const unreadCount = await deps.prisma.siteAgentHostConversation.count({ where: { ...scope,
    activityVersion: { gt: deps.prisma.siteAgentHostConversation.fields.readVersion } } })
  return { conversations: conversations.map(summary), unreadCount,
    nextCursor: rows.length > 50 && last ? Buffer.from(JSON.stringify({
      updatedAt: last.updatedAt.toISOString(), id: last.id,
    })).toString('base64url') : null }
}
export const readHostConversation = async (deps: Deps, actor: AuthorizedActionContext, input: {
  conversationId: string; instanceId: string; beforeTurnId?: string
}) => {
  const scope = await scopeFor(deps, actor)
  return deps.prisma.$transaction(async (tx) => {
    const conversation = await ownedConversation(tx, scope, input.conversationId)
    await recover(tx, input.conversationId)
    const page = await pageOfMessages(tx, input.conversationId, input.beforeTurnId)
    return { messages: page.messages, nextCursor: page.nextCursor, activityVersion: conversation.activityVersion,
      runningElsewhere: page.runningInstance !== null && page.runningInstance !== input.instanceId,
      interrupted: page.interrupted }
  })
}
export const markHostConversationRead = async (deps: Deps, actor: AuthorizedActionContext, input: {
  conversationId: string; throughVersion: number
}) => {
  const scope = await scopeFor(deps, actor)
  return deps.prisma.$transaction(async (tx) => {
    const row = await ownedConversation(tx, scope, input.conversationId)
    const readVersion = Math.max(row.readVersion, Math.min(row.activityVersion, input.throughVersion))
    await tx.siteAgentHostConversation.update({ where: { id: row.id }, 
      data: { readVersion, updatedAt: row.updatedAt } })
    return { readVersion }
  })
}
export const startHostTurn = async (deps: Deps, actor: AuthorizedActionContext, input: {
  conversationId?: string; clientTurnId: string; instanceId: string; text: string
}) => {
  const scope = await scopeFor(deps, actor)
  const sessionRef = actor.actionContext.sessionId ?? conflict()
  return deps.prisma.$transaction(async (tx) => {
    const inputDigest = digest(input.text)
    const previous = await tx.siteAgentHostTurn.findUnique({ where: { clientTurnId: input.clientTurnId } })
    if (previous) {
      await ownedConversation(tx, scope, previous.conversationId)
      if (previous.inputDigest !== inputDigest || previous.instanceId !== input.instanceId
        || previous.sessionRef !== sessionRef
        || (input.conversationId && input.conversationId !== previous.conversationId)) return conflict()
      return { conversationId: previous.conversationId, turnId: previous.id, status: previous.status }
    }
    const conversation = input.conversationId
      ? await ownedConversation(tx, scope, input.conversationId)
      : await tx.siteAgentHostConversation.create({ data: { ...scope, title: input.text.slice(0,120) } })
    // An identical submission may have committed while this request waited for the conversation lock.
    const raced=input.conversationId
      ? await tx.siteAgentHostTurn.findUnique({where:{clientTurnId:input.clientTurnId}}) : null
    if(raced) {
      if(raced.conversationId!==conversation.id || raced.inputDigest!==inputDigest
        || raced.instanceId!==input.instanceId || raced.sessionRef!==sessionRef) return conflict()
      return {conversationId:raced.conversationId,turnId:raced.id,status:raced.status}
    }
    await recover(tx, conversation.id)
    if (await tx.siteAgentHostTurn.findFirst({ where: { conversationId: conversation.id, status: 'running' } })) return conflict()
    const turn = await tx.siteAgentHostTurn.create({ data: { id: randomUUID(), conversationId: conversation.id,
      clientTurnId: input.clientTurnId, inputDigest, userText: input.text, instanceId: input.instanceId, sessionRef } })
    await tx.siteAgentHostConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } })
    return { conversationId: conversation.id, turnId: turn.id, status: turn.status }
  }).catch(async (error: unknown) => {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    return deps.prisma.$transaction(async (tx) => {
      const previous = await tx.siteAgentHostTurn.findUnique({ where: { clientTurnId: input.clientTurnId } })
      if (!previous) return conflict()
      await ownedConversation(tx, scope, previous.conversationId)
      if (previous.inputDigest !== digest(input.text) || previous.instanceId !== input.instanceId
        || previous.sessionRef !== sessionRef
        || (input.conversationId && input.conversationId !== previous.conversationId)) return conflict()
      return { conversationId: previous.conversationId, turnId: previous.id, status: previous.status }
    })
  })
}
const ownedTurn = async (tx: Tx, scope: Scope, actor: AuthorizedActionContext, id: string, instanceId: string) => {
  const turn = await tx.siteAgentHostTurn.findFirst({ where: { id, conversation: scope } })
  if (!turn) return conflict()
  await ownedConversation(tx, scope, turn.conversationId)
  const current = await tx.siteAgentHostTurn.findFirst({ where: { id, conversation: scope, status: 'running',
    instanceId, sessionRef: actor.actionContext.sessionId, updatedAt: { gte: cutoff() } } })
  return current ?? conflict()
}
/** Claim inference once. A retry never replays an issued page action or starts a second model call. */
export const answerHostTurnRound = async (deps: Deps, actor: AuthorizedActionContext, input: {
  turnId: string; roundIndex: number; input: SiteAgentChatInput
}) => {
  const scope = await scopeFor(deps, actor)
  const roundId = randomUUID()
  const turn = await deps.prisma.$transaction(async (tx) => {
    const current = await ownedTurn(tx, scope, actor, input.turnId, input.input.page.instanceId)
    const rounds = parseHostRounds(current.rounds)
    if (rounds.some((round) => round.roundIndex === input.roundIndex)) return conflict()
    if (input.roundIndex > 0) {
      const previous = rounds.find((round) => round.roundIndex === input.roundIndex - 1)
      if (!previous || (previous.status !== 'abandoned' && (previous.status !== 'ready' || !previous.actionDigest || !previous.actionClaimedAt))) return conflict()
    }
    const nextRounds: StoredHostRound[] = [
      ...rounds,
      {
        id: roundId,
        roundIndex: input.roundIndex,
        inputDigest: digest(input.input),
        status: 'processing',
        reply: '',
        actionDigest: null,
        actionName: null,
        cards: [],
        actionClaimedAt: null,
        createdAt: new Date().toISOString(),
      },
    ]
    await tx.siteAgentHostTurn.update({
      where: { id: current.id },
      data: { rounds: nextRounds as unknown as Prisma.InputJsonValue, updatedAt: new Date() },
    })
    return current
  })
  const markProcessingRound = async (nextStatus: 'abandoned' | 'interrupted', interruptTurn: boolean) => {
    await deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_agent_host_conversations WHERE id = ${turn.conversationId}::uuid FOR UPDATE`
      const current = await tx.siteAgentHostTurn.findUnique({ where: { id: turn.id } })
      if (!current) return
      const rounds = parseHostRounds(current.rounds).map((round) =>
        round.id === roundId && round.status === 'processing' ? { ...round, status: nextStatus } : round)
      await tx.siteAgentHostTurn.update({
        where: { id: turn.id },
        data: {
          rounds: rounds as unknown as Prisma.InputJsonValue,
          ...(interruptTurn && current.status === 'running' ? { status: 'interrupted' } : {}),
        },
      })
    })
  }
  try {
    const messages = await transcript(deps.prisma, turn.conversationId)
    const previous = await deps.prisma.siteAgentHostTurn.findFirst({ where: {
      conversationId: turn.conversationId, id: { not: turn.id },
    }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
    const uncertain = previous && ['stopped', 'interrupted'].includes(previous.status)
      && parseHostRounds(previous.rounds).some((round) => Boolean(round.actionClaimedAt))
    const answer = await answerSiteAgent({ ...deps,
      durableRound: { turnId: turn.id, first: input.roundIndex === 0 },
      ...(uncertain ? { historyWarning: 'uncertain_action' as const } : {}),
    }, actor, { ...input.input, messages })
    await scopeFor(deps, actor)
    const actionDigest = answer.action ? digest(answer.action) : null
    const activityVersion = await deps.prisma.$transaction(async (tx) => {
      const current = await ownedTurn(tx, scope, actor, input.turnId, input.input.page.instanceId)
      const updatedRounds = parseHostRounds(current.rounds).map((round) =>
        round.id === roundId
          ? {
              ...round,
              status: 'ready',
              reply: answer.reply.slice(0, 4000),
              actionDigest,
              actionName: answer.action?.name ?? null,
            }
          : round)
      await tx.siteAgentHostTurn.update({ where: { id: turn.id }, data: {
        rounds: updatedRounds as unknown as Prisma.InputJsonValue,
        updatedAt: new Date(), ...(!answer.action ? { status: answer.turnState === 'needs_input' ? 'needs_input' : 'completed' } : {}),
      } })
      const conversation = answer.reply
        ? await tx.siteAgentHostConversation.update({ where: { id: turn.conversationId },
          data: { activityVersion: { increment: 1 } } })
        : await tx.siteAgentHostConversation.findUniqueOrThrow({ where: { id: turn.conversationId } })
      return conversation.activityVersion
    })
    return { answer, actionDigest, activityVersion }
  } catch (error) {
    if (error instanceof SiteAgentError && error.code === 'SITE_AGENT_PAGE_CHANGED') {
      await markProcessingRound('abandoned', false)
      throw new SiteAgentError('SITE_AGENT_ROUND_ABANDONED', 'Read the changed page before continuing this turn.')
    }
    await markProcessingRound('interrupted', true)
    throw error
  }
}
export const claimHostTurnAction = async (deps: Deps, actor: AuthorizedActionContext, input: {
  turnId: string; roundIndex: number; instanceId: string; actionDigest: string
}) => {
  const scope = await scopeFor(deps, actor)
  const authority = await loadSiteAgentAuthority({ ...deps, actor })
  await requireSiteOccurrence(deps.prisma, actor, authority, input.turnId, input.instanceId, input.turnId, false)
  return deps.prisma.$transaction(async (tx) => {
    const turn = await ownedTurn(tx, scope, actor, input.turnId, input.instanceId)
    const rounds = parseHostRounds(turn.rounds)
    const idx = rounds.findIndex((round) =>
      round.roundIndex === input.roundIndex && round.status === 'ready'
      && round.actionDigest === input.actionDigest && !round.actionClaimedAt)
    if (idx < 0) return conflict()
    const nextRounds = rounds.map((round, i) => i === idx ? { ...round, actionClaimedAt: new Date().toISOString() } : round)
    await tx.siteAgentHostTurn.update({
      where: { id: input.turnId },
      data: { rounds: nextRounds as unknown as Prisma.InputJsonValue, updatedAt: new Date() },
    })
    return { claimed: true }
  })
}
export const stopHostTurn = async (deps: Deps, actor: AuthorizedActionContext, input: {
  turnId: string; instanceId: string; status: 'stopped' | 'interrupted'
}) => {
  const scope = await scopeFor(deps, actor)
  // Serialize cancellation with answer publication and action claims.
  await deps.prisma.$transaction(async (tx) => {
    const where = { id: input.turnId, conversation: scope, instanceId: input.instanceId,
      sessionRef: actor.actionContext.sessionId, status: 'running' }
    const turn = await tx.siteAgentHostTurn.findFirst({ where })
    if (!turn) return
    await ownedConversation(tx, scope, turn.conversationId)
    await tx.siteAgentHostTurn.updateMany({ where, data: { status: input.status } })
  })
  return { stopped: true }
}

/** Card references carry no business state or authority; every display resolves through the product again. */
export const recordHostTurnCards = async (deps: Deps, actor: AuthorizedActionContext, input: {
  turnId: string; roundIndex: number; instanceId: string; cards: unknown
}) => {
  const cards = HostCards.parse(input.cards)
  const scope = await scopeFor(deps, actor)
  return deps.prisma.$transaction(async (tx) => {
    const turn = await ownedTurn(tx,scope,actor,input.turnId,input.instanceId)
    const rounds = parseHostRounds(turn.rounds)
    const round = rounds.find((entry) => entry.roundIndex === input.roundIndex)
    if (!round || round.status !== 'ready' || !round.actionClaimedAt || round.actionName !== 'page_tool_execute') return conflict()
    const previous = HostCards.safeParse(round.cards)
    if (previous.success) {
      if (JSON.stringify(previous.data) !== JSON.stringify(cards)) return conflict()
      const conversation = await tx.siteAgentHostConversation.findUniqueOrThrow({where:{id:turn.conversationId}})
      return {cards:previous.data,activityVersion:conversation.activityVersion}
    }
    if (!Array.isArray(round.cards) || round.cards.length) return conflict()
    const nextRounds = rounds.map((entry) => entry.id === round.id ? { ...entry, cards } : entry)
    await tx.siteAgentHostTurn.update({
      where: { id: turn.id },
      data: { rounds: nextRounds as unknown as Prisma.InputJsonValue },
    })
    const conversation = await tx.siteAgentHostConversation.update({where:{id:turn.conversationId},
      data:{activityVersion:{increment:1}}})
    return {cards,activityVersion:conversation.activityVersion}
  })
}
