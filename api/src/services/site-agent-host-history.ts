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

type StoredHostTurn = {
  id: string
  clientTurnId: string
  inputDigest: string
  userText: string
  status: string
  instanceId: string
  sessionRef: string
  rounds: StoredHostRound[]
  createdAt: string
  updatedAt: string
}

const parseHostRounds = (value: unknown): StoredHostRound[] => {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is StoredHostRound =>
    Boolean(item && typeof item === 'object'
      && typeof (item as Record<string, unknown>).id === 'string'
      && typeof (item as Record<string, unknown>).roundIndex === 'number'))
}

const parseHostTurns = (value: unknown): StoredHostTurn[] => {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string'))
    .map((item) => ({
      id: String(item.id),
      clientTurnId: String(item.clientTurnId ?? ''),
      inputDigest: String(item.inputDigest ?? ''),
      userText: String(item.userText ?? ''),
      status: String(item.status ?? 'running'),
      instanceId: String(item.instanceId ?? ''),
      sessionRef: String(item.sessionRef ?? ''),
      rounds: parseHostRounds(item.rounds),
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
    }))
}

const compareTurnsDesc = (a: StoredHostTurn, b: StoredHostTurn): number =>
  (new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) || b.id.localeCompare(a.id)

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
const findConversationIdByTurnId = async (tx: Tx, scope: Scope, turnId: string): Promise<string | null> => {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id::text AS id
    FROM site_agent_host_conversations
    WHERE installation_id = ${scope.installationId}::uuid
      AND external_subject_ref = ${scope.externalSubjectRef}
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(turns) AS elem WHERE elem->>'id' = ${turnId})
    LIMIT 1`
  return rows[0]?.id ?? null
}
const recover = async (
  tx: Tx,
  conversation: { id: string; turns: unknown; updatedAt: Date },
): Promise<StoredHostTurn[]> => {
  const turns = parseHostTurns(conversation.turns)
  const limitMs = cutoff().getTime()
  let changed = false
  const next = turns.map((turn) => {
    if (turn.status === 'running' && new Date(turn.updatedAt).getTime() < limitMs) {
      changed = true
      return { ...turn, status: 'interrupted', updatedAt: new Date().toISOString() }
    }
    return turn
  })
  if (changed) {
    await tx.siteAgentHostConversation.update({
      where: { id: conversation.id },
      data: { turns: next as unknown as Prisma.InputJsonValue, updatedAt: conversation.updatedAt },
    })
  }
  return next
}
const summary = (row: { id: string; title: string; updatedAt: Date;
  activityVersion: number; readVersion: number }) => ({
  id: row.id, title: row.title, updatedAt: row.updatedAt.toISOString(),
  activityVersion: row.activityVersion, readVersion: row.readVersion,
})
const pageOfMessagesFromTurns = (allTurns: StoredHostTurn[], beforeTurnId?: string) => {
  const before = beforeTurnId ? allTurns.find((turn) => turn.id === beforeTurnId) ?? null : null
  if (beforeTurnId && !before) return conflict()
  const beforeTime = before ? new Date(before.createdAt).getTime() : null
  const turns = allTurns
    .filter((turn) => {
      if (!before || beforeTime === null) return true
      const time = new Date(turn.createdAt).getTime()
      return time < beforeTime || (time === beforeTime && turn.id < before.id)
    })
    .sort(compareTurnsDesc)
    .slice(0, 6)
  const selected = turns.slice(0, 5)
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
const transcript = async (prisma: Pick<PrismaClient, 'siteAgentHostConversation'>, conversationId: string) => {
  const conv = await prisma.siteAgentHostConversation.findUnique({
    where: { id: conversationId },
    select: { turns: true },
  })
  const page = pageOfMessagesFromTurns(parseHostTurns(conv?.turns))
  const messages = page.messages.filter((message) => message.content.trim()).map(({ role, content }) => ({ role, content }))
  let goal = messages.length - 1
  while (goal > 0 && messages[goal]?.role !== 'user') goal -= 1
  const current = messages.slice(goal)
  if (current.length >= 20) return [current[0]!, ...current.slice(-19)]
  return [...messages.slice(Math.max(0, goal - (20 - current.length)), goal), ...current]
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
  const conversations = rows.slice(0, 50)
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
    const turns = await recover(tx, conversation)
    const page = pageOfMessagesFromTurns(turns, input.beforeTurnId)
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
class HostTurnClientIdRaced extends Error {}

export const startHostTurn = async (deps: Deps, actor: AuthorizedActionContext, input: {
  conversationId?: string; clientTurnId: string; instanceId: string; text: string
}) => {
  const scope = await scopeFor(deps, actor)
  const sessionRef = actor.actionContext.sessionId ?? conflict()
  const replayExisting = async (tx: Tx) => {
    const prevConv = await tx.siteAgentHostConversation.findFirst({
      where: { clientTurnIds: { has: input.clientTurnId } },
    })
    if (!prevConv) return conflict()
    const locked = await ownedConversation(tx, scope, prevConv.id)
    const previous = parseHostTurns(locked.turns).find((t) => t.clientTurnId === input.clientTurnId)
    if (!previous || previous.inputDigest !== digest(input.text) || previous.instanceId !== input.instanceId
      || previous.sessionRef !== sessionRef
      || (input.conversationId && input.conversationId !== locked.id)) return conflict()
    return { conversationId: locked.id, turnId: previous.id, status: previous.status }
  }
  return deps.prisma.$transaction(async (tx) => {
    const inputDigest = digest(input.text)
    const prevConv = await tx.siteAgentHostConversation.findFirst({
      where: { clientTurnIds: { has: input.clientTurnId } },
    })
    if (prevConv) {
      const locked = await ownedConversation(tx, scope, prevConv.id)
      const previous = parseHostTurns(locked.turns).find((t) => t.clientTurnId === input.clientTurnId)
      if (!previous || previous.inputDigest !== inputDigest || previous.instanceId !== input.instanceId
        || previous.sessionRef !== sessionRef
        || (input.conversationId && input.conversationId !== locked.id)) return conflict()
      return { conversationId: locked.id, turnId: previous.id, status: previous.status }
    }
    const conversation = input.conversationId
      ? await ownedConversation(tx, scope, input.conversationId)
      : await tx.siteAgentHostConversation.create({ data: { ...scope, title: input.text.slice(0, 120) } })
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`site-agent-host-turn:${input.clientTurnId}`}, 0))`
    const racedConv = await tx.siteAgentHostConversation.findFirst({
      where: { clientTurnIds: { has: input.clientTurnId } },
    })
    if (racedConv) {
      if (!input.conversationId && racedConv.id !== conversation.id) {
        throw new HostTurnClientIdRaced()
      }
      const raced = parseHostTurns(racedConv.turns).find((t) => t.clientTurnId === input.clientTurnId)
      if (!raced || racedConv.id !== conversation.id || raced.inputDigest !== inputDigest
        || raced.instanceId !== input.instanceId || raced.sessionRef !== sessionRef) return conflict()
      return { conversationId: conversation.id, turnId: raced.id, status: raced.status }
    }
    const turns = await recover(tx, conversation)
    if (turns.some((t) => t.status === 'running')) return conflict()
    const now = new Date()
    const nowIso = now.toISOString()
    const turn: StoredHostTurn = {
      id: randomUUID(),
      clientTurnId: input.clientTurnId,
      inputDigest,
      userText: input.text,
      status: 'running',
      instanceId: input.instanceId,
      sessionRef,
      rounds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    }
    const nextTurns = [...turns, turn]
    const nextClientTurnIds = [...conversation.clientTurnIds, input.clientTurnId]
    await tx.siteAgentHostConversation.update({
      where: { id: conversation.id },
      data: {
        turns: nextTurns as unknown as Prisma.InputJsonValue,
        clientTurnIds: nextClientTurnIds,
        updatedAt: now,
      },
    })
    return { conversationId: conversation.id, turnId: turn.id, status: turn.status }
  }).catch(async (error: unknown) => {
    if (error instanceof HostTurnClientIdRaced) {
      return deps.prisma.$transaction(replayExisting)
    }
    throw error
  })
}
const ownedTurn = async (tx: Tx, scope: Scope, actor: AuthorizedActionContext, id: string, instanceId: string) => {
  const convId = await findConversationIdByTurnId(tx, scope, id)
  if (!convId) return conflict()
  const conversation = await ownedConversation(tx, scope, convId)
  const turns = parseHostTurns(conversation.turns)
  const current = turns.find((t) =>
    t.id === id
    && t.status === 'running'
    && t.instanceId === instanceId
    && t.sessionRef === actor.actionContext.sessionId
    && new Date(t.updatedAt).getTime() >= cutoff().getTime())
  if (!current) return conflict()
  return { conversation, turns, turn: current }
}
/** Claim inference once. A retry never replays an issued page action or starts a second model call. */
export const answerHostTurnRound = async (deps: Deps, actor: AuthorizedActionContext, input: {
  turnId: string; roundIndex: number; input: SiteAgentChatInput
}) => {
  const scope = await scopeFor(deps, actor)
  const roundId = randomUUID()
  const claimed = await deps.prisma.$transaction(async (tx) => {
    const { conversation, turns, turn: current } = await ownedTurn(tx, scope, actor, input.turnId, input.input.page.instanceId)
    const rounds = parseHostRounds(current.rounds)
    if (rounds.some((round) => round.roundIndex === input.roundIndex)) return conflict()
    if (input.roundIndex > 0) {
      const previous = rounds.find((round) => round.roundIndex === input.roundIndex - 1)
      if (!previous || (previous.status !== 'abandoned' && (previous.status !== 'ready' || !previous.actionDigest || !previous.actionClaimedAt))) return conflict()
    }
    const nowIso = new Date().toISOString()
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
        createdAt: nowIso,
      },
    ]
    const nextTurns = turns.map((t) => t.id === current.id ? { ...t, rounds: nextRounds, updatedAt: nowIso } : t)
    await tx.siteAgentHostConversation.update({
      where: { id: conversation.id },
      data: { turns: nextTurns as unknown as Prisma.InputJsonValue, updatedAt: conversation.updatedAt },
    })
    return { conversationId: conversation.id, turnId: current.id }
  })
  const markProcessingRound = async (nextStatus: 'abandoned' | 'interrupted', interruptTurn: boolean) => {
    await deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_agent_host_conversations WHERE id = ${claimed.conversationId}::uuid FOR UPDATE`
      const conversation = await tx.siteAgentHostConversation.findUnique({ where: { id: claimed.conversationId } })
      if (!conversation) return
      const turns = parseHostTurns(conversation.turns)
      const current = turns.find((t) => t.id === claimed.turnId)
      if (!current) return
      const nowIso = new Date().toISOString()
      const rounds = parseHostRounds(current.rounds).map((round) =>
        round.id === roundId && round.status === 'processing' ? { ...round, status: nextStatus } : round)
      const nextTurns = turns.map((t) =>
        t.id === claimed.turnId
          ? {
              ...t,
              rounds,
              ...(interruptTurn && t.status === 'running' ? { status: 'interrupted' } : {}),
              updatedAt: nowIso,
            }
          : t)
      await tx.siteAgentHostConversation.update({
        where: { id: conversation.id },
        data: { turns: nextTurns as unknown as Prisma.InputJsonValue, updatedAt: conversation.updatedAt },
      })
    })
  }
  try {
    const messages = await transcript(deps.prisma, claimed.conversationId)
    const convForPrev = await deps.prisma.siteAgentHostConversation.findUnique({
      where: { id: claimed.conversationId },
      select: { turns: true },
    })
    const previous = parseHostTurns(convForPrev?.turns)
      .filter((t) => t.id !== claimed.turnId)
      .sort(compareTurnsDesc)[0] ?? null
    const uncertain = previous && ['stopped', 'interrupted'].includes(previous.status)
      && parseHostRounds(previous.rounds).some((round) => Boolean(round.actionClaimedAt))
    const answer = await answerSiteAgent({ ...deps,
      durableRound: { turnId: claimed.turnId, first: input.roundIndex === 0 },
      ...(uncertain ? { historyWarning: 'uncertain_action' as const } : {}),
    }, actor, { ...input.input, messages })
    await scopeFor(deps, actor)
    const actionDigest = answer.action ? digest(answer.action) : null
    const activityVersion = await deps.prisma.$transaction(async (tx) => {
      const { conversation, turns, turn: current } = await ownedTurn(tx, scope, actor, input.turnId, input.input.page.instanceId)
      const nowIso = new Date().toISOString()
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
      const nextTurns = turns.map((t) =>
        t.id === current.id
          ? {
              ...t,
              rounds: updatedRounds,
              updatedAt: nowIso,
              ...(!answer.action ? { status: answer.turnState === 'needs_input' ? 'needs_input' : 'completed' } : {}),
            }
          : t)
      const updatedConv = await tx.siteAgentHostConversation.update({
        where: { id: conversation.id },
        data: {
          turns: nextTurns as unknown as Prisma.InputJsonValue,
          ...(answer.reply ? { activityVersion: { increment: 1 } } : { updatedAt: conversation.updatedAt }),
        },
      })
      return updatedConv.activityVersion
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
    const { conversation, turns, turn } = await ownedTurn(tx, scope, actor, input.turnId, input.instanceId)
    const rounds = parseHostRounds(turn.rounds)
    const idx = rounds.findIndex((round) =>
      round.roundIndex === input.roundIndex && round.status === 'ready'
      && round.actionDigest === input.actionDigest && !round.actionClaimedAt)
    if (idx < 0) return conflict()
    const nowIso = new Date().toISOString()
    const nextRounds = rounds.map((round, i) => i === idx ? { ...round, actionClaimedAt: nowIso } : round)
    const nextTurns = turns.map((t) => t.id === turn.id ? { ...t, rounds: nextRounds, updatedAt: nowIso } : t)
    await tx.siteAgentHostConversation.update({
      where: { id: conversation.id },
      data: { turns: nextTurns as unknown as Prisma.InputJsonValue, updatedAt: conversation.updatedAt },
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
    const convId = await findConversationIdByTurnId(tx, scope, input.turnId)
    if (!convId) return
    const conversation = await ownedConversation(tx, scope, convId)
    const turns = parseHostTurns(conversation.turns)
    let matched = false
    const nextTurns = turns.map((t) => {
      if (t.id === input.turnId && t.instanceId === input.instanceId
        && t.sessionRef === actor.actionContext.sessionId && t.status === 'running') {
        matched = true
        return { ...t, status: input.status, updatedAt: new Date().toISOString() }
      }
      return t
    })
    if (!matched) return
    await tx.siteAgentHostConversation.update({
      where: { id: conversation.id },
      data: { turns: nextTurns as unknown as Prisma.InputJsonValue, updatedAt: conversation.updatedAt },
    })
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
    const { conversation, turns, turn } = await ownedTurn(tx, scope, actor, input.turnId, input.instanceId)
    const rounds = parseHostRounds(turn.rounds)
    const round = rounds.find((entry) => entry.roundIndex === input.roundIndex)
    if (!round || round.status !== 'ready' || !round.actionClaimedAt || round.actionName !== 'page_tool_execute') return conflict()
    const previous = HostCards.safeParse(round.cards)
    if (previous.success) {
      if (JSON.stringify(previous.data) !== JSON.stringify(cards)) return conflict()
      return { cards: previous.data, activityVersion: conversation.activityVersion }
    }
    if (!Array.isArray(round.cards) || round.cards.length) return conflict()
    const nextRounds = rounds.map((entry) => entry.id === round.id ? { ...entry, cards } : entry)
    const nextTurns = turns.map((t) => t.id === turn.id ? { ...t, rounds: nextRounds } : t)
    const updatedConv = await tx.siteAgentHostConversation.update({
      where: { id: conversation.id },
      data: { turns: nextTurns as unknown as Prisma.InputJsonValue, activityVersion: { increment: 1 } },
    })
    return { cards, activityVersion: updatedConv.activityVersion }
  })
}
