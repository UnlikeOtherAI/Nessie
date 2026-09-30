import { Prisma, type PrismaClient } from '@prisma/client'
import { canUserReadRunBasis, resolveDisclosureViewer, viewerSatisfiesBasis,
  type BasisScopeRow } from '@nessie/runtime'
import { CONVERSATION_PREVIEW_MAX_CHARS, CONVERSATION_PROGRESS_LINE_MAX_CHARS,
  parseRunId, type ActiveRunStatus, type AgentConversationRecord,
  type RunOutcome, type UoaSessionIdentity } from '@nessie/schemas'

const ACTIVE_RUN_STATUSES = [
  'pending',
  'running',
  'waiting_approval',
  'waiting_input',
] as const satisfies readonly ActiveRunStatus[]

const TERMINAL_RUN_STATUSES = [
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly RunOutcome[]

/**
 * The newest thought-log line of a running run, or nothing.
 *
 * The *gate* is the thinking bubble's own — `canUserReadRunBasis`, the function
 * `loadThreadThinking` uses — because a viewer withheld a run's reply must be
 * withheld what it is thinking, here as there. Only the read differs: the
 * bubble wants a tail to scroll, a conversation row wants one line.
 */
export const loadRunProgressLine = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    runId: string
    /** The request's live UOA assertion; explicit undefined on a no-IdP read. */
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<string | null> => {
  if (!(await canUserReadRunBasis(prisma, input))) return null

  const chunk = await prisma.runThinkingChunk.findFirst({
    where: { runId: input.runId },
    orderBy: { id: 'desc' },
    select: { content: true },
  })
  if (!chunk) return null

  const line = chunk.content.replace(/\s+/g, ' ').trim()
  return line ? line.slice(0, CONVERSATION_PROGRESS_LINE_MAX_CHARS) : null
}

const uuidList = (ids: string[]): Prisma.Sql =>
  Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))

/**
 * One row of the list, once its agent is known.
 *
 * A run belongs to an *agent in a thread*, not to a thread: a room bound to two
 * agents holds both their runs in its one General thread, so a row keyed on the
 * thread alone would show one agent's card the other's work — "Running" under a
 * name that is not running anything.
 */
export type ConversationScope = { agentId: string; threadId: string }

/** `(thread_id, agent_id)` as one SQL tuple list, so both loads stay one query. */
const scopeTuples = (scopes: ConversationScope[]): Prisma.Sql =>
  Prisma.join(
    scopes.map((scope) => Prisma.sql`(${scope.threadId}::uuid, ${scope.agentId}::uuid)`),
  )

type PreviewRow = { thread_id: string; id: string; content: string }

/**
 * The newest message a viewer may read, at most
 * `CONVERSATION_PREVIEW_MAX_CHARS` of it.
 *
 * The predicate is the one every other message read applies —
 * `resolveDisclosureViewer` + `viewerSatisfiesBasis` (`@nessie/runtime`), what
 * `listThreadMessages` withholds a feed row with and what `canUserReadRunBasis`
 * asks on the run side for `progressLine`. Fail closed on an **unsatisfied**
 * basis, not on the existence of one: the previous rule (any
 * `message_basis_scopes` row at all) hid a reply from the very person who asked
 * for it, because an assistant-started conversation's reply carries the
 * requester's own DM as its lineage.
 *
 * A withheld newest message contributes null rather than an older readable
 * line: reaching past it would tell the list that something newer exists.
 * Grants are deliberately not consulted here — a preview is a quotation in a
 * list, with none of the "readable, but not yours to pass on" framing the
 * conversation itself carries, so a grant-only read stays inside the thread.
 *
 * Two queries, whatever the page size: `DISTINCT ON` for the newest row per
 * thread, then the basis rows for exactly those ids. A page carrying no basis
 * at all resolves no viewer and costs nothing further.
 */
export const loadLastMessagePreviews = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    threadIds: string[]
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<Map<string, string>> => {
  const previews = new Map<string, string>()
  if (input.threadIds.length === 0) return previews

  const rows = await prisma.$queryRaw<PreviewRow[]>(Prisma.sql`
    SELECT DISTINCT ON (m.thread_id)
      m.thread_id AS thread_id,
      m.id AS id,
      m.content AS content
    FROM "messages" m
    WHERE m.thread_id IN (${uuidList(input.threadIds)})
      AND m.deleted_at IS NULL
      AND m.role::text <> 'system'
    ORDER BY m.thread_id, m.created_at DESC, m.id DESC
  `)
  if (rows.length === 0) return previews

  const basisRows = await prisma.messageBasisScope.findMany({
    where: { messageId: { in: rows.map((row) => row.id) } },
    select: { messageId: true, scopeId: true, scopeType: true },
  })
  const basisByMessage = new Map<string, BasisScopeRow[]>()
  for (const row of basisRows) {
    const basis = basisByMessage.get(row.messageId) ?? []
    basis.push({ scopeId: row.scopeId, scopeType: row.scopeType })
    basisByMessage.set(row.messageId, basis)
  }
  // Resolved once for the whole page, never once per row.
  const viewer = basisRows.length > 0
    ? await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
      uoaIdentity: input.uoaIdentity,
    })
    : null

  for (const row of rows) {
    const basis = basisByMessage.get(row.id)
    if (basis && !(viewer && viewerSatisfiesBasis(basis, viewer))) continue
    // One line, always: a row and a card each give this a single line, and a
    // preview that carried the message's own newlines would either be clipped
    // by CSS or push the row's height around.
    const preview = row.content.replace(/\s+/g, ' ').trim()
    if (preview) previews.set(row.thread_id, preview.slice(0, CONVERSATION_PREVIEW_MAX_CHARS))
  }
  return previews
}

type ActiveRunRow = {
  thread_id: string
  id: string
  status: ActiveRunStatus
  started_at: Date | null
}

export const loadActiveRuns = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    scopes: ConversationScope[]
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<Map<string, NonNullable<AgentConversationRecord['activeRun']>>> => {
  const active = new Map<string, NonNullable<AgentConversationRecord['activeRun']>>()
  if (input.scopes.length === 0) return active

  const rows = await prisma.$queryRaw<ActiveRunRow[]>(Prisma.sql`
    SELECT DISTINCT ON (r.thread_id)
      r.thread_id AS thread_id,
      r.id AS id,
      r.status AS status,
      r.started_at AS started_at
    FROM "runs" r
    WHERE (r.thread_id, r.agent_id) IN (${scopeTuples(input.scopes)})
      AND r.status::text IN (${Prisma.join(ACTIVE_RUN_STATUSES.map((status) => Prisma.sql`${status}`))})
    ORDER BY r.thread_id, r.created_at DESC, r.id DESC
  `)

  for (const row of rows) {
    active.set(row.thread_id, {
      id: parseRunId(row.id),
      status: row.status,
      startedAt: row.started_at?.toISOString() ?? null,
      // Only a *running* run is doing something now; a queued one has written
      // nothing and a waiting one is waiting on a person, not on itself.
      progressLine:
        row.status === 'running'
          ? await loadRunProgressLine(prisma, {
            organizationId: input.organizationId,
            runId: row.id,
            uoaIdentity: input.uoaIdentity,
            userId: input.userId,
          })
          : null,
    })
  }
  return active
}

type OutcomeRow = { thread_id: string; status: RunOutcome }

export const loadLastRunOutcomes = async (
  prisma: PrismaClient,
  scopes: ConversationScope[],
): Promise<Map<string, RunOutcome>> => {
  const outcomes = new Map<string, RunOutcome>()
  if (scopes.length === 0) return outcomes

  const rows = await prisma.$queryRaw<OutcomeRow[]>(Prisma.sql`
    SELECT DISTINCT ON (r.thread_id)
      r.thread_id AS thread_id,
      r.status AS status
    FROM "runs" r
    WHERE (r.thread_id, r.agent_id) IN (${scopeTuples(scopes)})
      AND r.status::text IN (${Prisma.join(TERMINAL_RUN_STATUSES.map((status) => Prisma.sql`${status}`))})
    ORDER BY r.thread_id, r.finished_at DESC NULLS LAST, r.created_at DESC, r.id DESC
  `)

  for (const row of rows) outcomes.set(row.thread_id, row.status)
  return outcomes
}

