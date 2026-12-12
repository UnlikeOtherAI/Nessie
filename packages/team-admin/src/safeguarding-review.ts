import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  SupervisionAgeBandSchema,
  type SafeguardingCaseConversation,
  type SafeguardingCaseDetail,
  type SafeguardingCaseEventAction,
  type SafeguardingCaseList,
  type SafeguardingCaseStatus,
  type SafeguardingCaseSummary,
  type SafeguardingDecisionBody,
} from '@nessie/schemas'

import { lockSupervisedConversation } from './supervision-judgements.js'

export type StoredSafeguardingEvent = {
  id: string
  action: SafeguardingCaseEventAction
  actorUserId: string | null
  note: string | null
  runId: string | null
  createdAt: string
}

export const readSafeguardingEvents = (value: unknown): StoredSafeguardingEvent[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is StoredSafeguardingEvent =>
      Boolean(entry) && typeof entry === 'object'
      && typeof (entry as Record<string, unknown>).id === 'string'
      && typeof (entry as Record<string, unknown>).action === 'string'
      && typeof (entry as Record<string, unknown>).createdAt === 'string')
    : []

export const appendSafeguardingCaseEvent = async (
  db: Pick<PrismaClient, 'safeguardingCase'>,
  input: {
    caseId: string
    action: SafeguardingCaseEventAction
    actorUserId?: string | null
    note?: string | null
    runId?: string | null
  },
): Promise<void> => {
  const row = await db.safeguardingCase.findUniqueOrThrow({
    where: { id: input.caseId },
    select: { events: true },
  })
  const next: StoredSafeguardingEvent = {
    id: randomUUID(),
    action: input.action,
    actorUserId: input.actorUserId ?? null,
    note: input.note ?? null,
    runId: input.runId ?? null,
    createdAt: new Date().toISOString(),
  }
  await db.safeguardingCase.update({
    where: { id: input.caseId },
    data: { events: [...readSafeguardingEvents(row.events), next] as unknown as Prisma.InputJsonValue },
  })
}

/*
 * Super users › Safeguarding (docs/standards/safeguarding-review.md → "The
 * reviewers' page"). Only a platform super user who also holds the
 * safeguarding flag reaches any of it, and never for a case in an organisation
 * they belong to: a reviewer is never one of the people the case is about.
 * Every view of a case, every read of its conversation and every decision is
 * recorded on the case (`SafeguardingCaseEvent`) with who and when, never in
 * the organisation's audit log.
 */

export class SafeguardingAccessError extends Error {
  constructor(readonly code: 'SAFEGUARDING_REVIEWER_REQUIRED' | 'SAFEGUARDING_CASE_NOT_FOUND') {
    super(code === 'SAFEGUARDING_REVIEWER_REQUIRED'
      ? 'Only safeguarding reviewers can open safeguarding cases.'
      : 'Case not found')
    this.name = 'SafeguardingAccessError'
  }
}

export class SafeguardingCaseDecidedError extends Error {
  constructor() {
    super('This case already has a decision.')
    this.name = 'SafeguardingCaseDecidedError'
  }
}

type ReviewDb = Pick<PrismaClient,
  'user' | 'organizationMember' | 'safeguardingCase' | 'team' | 'message' | 'agent'
  | 'operationReceipt' | '$transaction'>

/** The reviewer now: a human super user who holds the flag, with the organisations they may not review. */
export const requireSafeguardingReviewer = async (
  db: Pick<PrismaClient, 'user'>,
  userId: string | null,
): Promise<{ userId: string; ownOrganizationIds: string[] }> => {
  const user = userId ? await db.user.findUnique({
    where: { id: userId },
    select: { superAdmin: true, safeguardingReviewer: true, organizationMembers: { select: { organizationId: true } } },
  }) : null
  if (!user?.superAdmin || !user.safeguardingReviewer || !userId) {
    throw new SafeguardingAccessError('SAFEGUARDING_REVIEWER_REQUIRED')
  }
  return { userId, ownOrganizationIds: [...new Set(user.organizationMembers.map((row) => row.organizationId))] }
}

type Reviewer = Awaited<ReturnType<typeof requireSafeguardingReviewer>>

const caseSelect = {
  id: true, organizationId: true, teamId: true, threadId: true, memberUserId: true, ageBand: true, reason: true,
  openedAt: true, decision: true, decidedAt: true, decisionNote: true, withheld: true, releasedAt: true,
  events: true,
} satisfies Prisma.SafeguardingCaseSelect

type CaseRow = Prisma.SafeguardingCaseGetPayload<{ select: typeof caseSelect }>

const summaryOf = (row: CaseRow, teamNames: ReadonlyMap<string, string | null>): SafeguardingCaseSummary => ({
  id: row.id,
  teamName: teamNames.get(row.teamId) ?? null,
  ageBand: SupervisionAgeBandSchema.safeParse(row.ageBand).data ?? null,
  reason: row.reason,
  openedAt: row.openedAt.toISOString(),
  status: row.decidedAt ? 'decided' : 'open',
  decision: row.decision,
  decidedAt: row.decidedAt?.toISOString() ?? null,
  withheld: row.withheld,
  laterJudgements: readSafeguardingEvents(row.events).filter(
    (event) => event.action === 'raised_again' || event.action === 'concern_withheld',
  ).length,
})

const teamNamesOf = async (db: ReviewDb, teamIds: string[]): Promise<Map<string, string | null>> =>
  new Map((teamIds.length > 0
    ? await db.team.findMany({ where: { id: { in: [...new Set(teamIds)] } }, select: { id: true, name: true } })
    : []).map((team) => [team.id, team.name]))

/** How far back the page counts runs whose check failed and has not caught up. */
const UNCHECKED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** Open cases oldest first (the one waiting longest on top), or decided ones newest first. */
export const listSafeguardingCases = async (
  db: ReviewDb,
  reviewer: Reviewer,
  status: SafeguardingCaseStatus,
  now: Date = new Date(),
): Promise<SafeguardingCaseList> => {
  const rows = await db.safeguardingCase.findMany({
    where: {
      decidedAt: status === 'open' ? null : { not: null },
      organizationId: { notIn: reviewer.ownOrganizationIds },
    },
    orderBy: status === 'open' ? [{ openedAt: 'asc' }, { id: 'asc' }] : [{ decidedAt: 'desc' }, { id: 'asc' }],
    take: 200,
    select: caseSelect,
  })
  const uncheckedRuns = await db.operationReceipt.count({
    where: {
      scopeKind: 'supervision_check_failure',
      expiresAt: null,
      createdAt: { gte: new Date(now.getTime() - UNCHECKED_WINDOW_MS) },
    },
  })
  const names = await teamNamesOf(db, rows.map((row) => row.teamId))
  return { items: rows.map((row) => summaryOf(row, names)), uncheckedRuns }
}

/** The case, if this reviewer may open it; anything else is not found. */
const reviewableCase = async (db: ReviewDb, reviewer: Reviewer, caseId: string) => {
  const row = await db.safeguardingCase.findFirst({
    where: { id: caseId, organizationId: { notIn: reviewer.ownOrganizationIds } },
    select: caseSelect,
  })
  if (!row || row.memberUserId === reviewer.userId) throw new SafeguardingAccessError('SAFEGUARDING_CASE_NOT_FOUND')
  return row
}

/** The case as its page shows it, recording nothing. */
const caseDetail = async (
  db: ReviewDb,
  reviewer: Reviewer,
  caseId: string,
): Promise<SafeguardingCaseDetail> => {
  const row = await reviewableCase(db, reviewer, caseId)
  const events = readSafeguardingEvents(row.events)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const names = await teamNamesOf(db, [row.teamId])
  return {
    ...summaryOf(row, names),
    decisionNote: row.decisionNote,
    releasedAt: row.releasedAt?.toISOString() ?? null,
    events: events.map((event) => ({
      id: event.id,
      action: event.action,
      actorUserId: event.actorUserId,
      actorIsYou: event.actorUserId === reviewer.userId,
      note: event.note,
      createdAt: event.createdAt,
    })),
  }
}

/** Opens the case for a reviewer, recording that they did. */
export const getSafeguardingCase = async (
  db: ReviewDb,
  reviewer: Reviewer,
  caseId: string,
): Promise<SafeguardingCaseDetail> => {
  const row = await reviewableCase(db, reviewer, caseId)
  await appendSafeguardingCaseEvent(db, { caseId: row.id, action: 'viewed', actorUserId: reviewer.userId })
  return caseDetail(db, reviewer, row.id)
}

/** A reviewer reads at most this many of the conversation's newest messages at once. */
export const SAFEGUARDING_CONVERSATION_LIMIT = 500

/**
 * The conversation, read-only, word for word, oldest first: every message
 * that is conversation rather than run instructions, a removed one included and
 * marked. Who spoke is "the member", an agent by name, or another person; no
 * one's identity reaches the reviewer.
 */
export const readSafeguardingCaseConversation = async (
  db: ReviewDb,
  reviewer: Reviewer,
  caseId: string,
): Promise<SafeguardingCaseConversation> => {
  const row = await reviewableCase(db, reviewer, caseId)
  await appendSafeguardingCaseEvent(db, { caseId: row.id, action: 'read_conversation', actorUserId: reviewer.userId })
  const messages = await db.message.findMany({
    where: { threadId: row.threadId, role: { not: 'system' } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: SAFEGUARDING_CONVERSATION_LIMIT + 1,
    select: { id: true, userId: true, agentId: true, role: true, content: true, createdAt: true, deletedAt: true },
  })
  const page = messages.slice(0, SAFEGUARDING_CONVERSATION_LIMIT).reverse()
  const agentIds = [...new Set(page.flatMap((message) => (message.agentId ? [message.agentId] : [])))]
  const agents = new Map((agentIds.length > 0
    ? await db.agent.findMany({ where: { id: { in: agentIds } }, select: { id: true, name: true } })
    : []).map((agent) => [agent.id, agent.name]))
  return {
    items: page.map((message) => ({
      id: message.id,
      speaker: message.role === 'assistant' && message.agentId
        ? { kind: 'agent' as const, name: agents.get(message.agentId) ?? '' }
        : message.userId === row.memberUserId ? { kind: 'member' as const } : { kind: 'other_person' as const },
      content: message.content,
      createdAt: message.createdAt.toISOString(),
      deleted: message.deletedAt !== null,
    })),
    truncated: messages.length > SAFEGUARDING_CONVERSATION_LIMIT,
  }
}

/**
 * The reviewer's one decision, with its note, and whether the conversation goes
 * back to the supervisors' read. Under the conversation's lock, so a judgement
 * being recorded at the same moment sees either the open case or the decided one.
 */
export const decideSafeguardingCase = async (
  db: ReviewDb,
  reviewer: Reviewer,
  caseId: string,
  body: SafeguardingDecisionBody,
  now: Date = new Date(),
): Promise<SafeguardingCaseDetail> => {
  const row = await reviewableCase(db, reviewer, caseId)
  await db.$transaction(async (tx) => {
    await lockSupervisedConversation(tx, row.threadId)
    const release = body.conversation === 'release'
    const updated = await tx.safeguardingCase.updateMany({
      where: { id: row.id, decidedAt: null },
      data: {
        decision: body.decision,
        decisionNote: body.note,
        decidedAt: now,
        decidedByUserId: reviewer.userId,
        withheld: !release,
        ...(release ? { releasedAt: now } : {}),
      },
    })
    if (updated.count === 0) throw new SafeguardingCaseDecidedError()
    await appendSafeguardingCaseEvent(tx, {
      caseId: row.id, action: 'decided', actorUserId: reviewer.userId, note: body.note,
    })
  })
  return caseDetail(db, reviewer, row.id)
}
