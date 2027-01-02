import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { DevSessionOrganizeStateSchema, DevT3GroupStateSchema, DevWorkSessionSchema, type DevT3GroupState,
  type DevSessionState, type DevSessionLog, type DevSessionLogQuery } from '@nessie/schemas'
import { DevT3Client, DevT3Error, t3TurnBusy, t3WorkInFlight } from './dev-t3-client.js'
import { precedingWriter } from './dev-t3-subagents.js'

export const t3State = (status: string): DevSessionState => {
  switch (status) {
    case 'preparing': case 'queued': case 'starting': return 'starting'
    case 'running': return 'working'
    case 'waiting': return 'waiting'
    case 'failed': return 'failed'
    case 'idle': case 'completed': case 'cancelled': case 'interrupted': case 'rolled_back': return 'idle'
    default: return 'unknown'
  }
}

export const publicThreadUrl = (link?: string): string | null => {
  if (!link) return null
  // T3 returns a hosted URL, a Markdown link, or an angle-bracketed autolink.
  const markdown = /^\[[^\[\]\r\n]*\]\((?:<([^<>]+)>|([^()\s]+))\)$/.exec(link)
  const href = markdown?.[1] ?? markdown?.[2] ?? /^<([^<>]+)>$/.exec(link)?.[1] ?? link
  if (!URL.canParse(href)) return null
  const url = new URL(href)
  if (url.username || url.password) return null
  if (url.protocol === 'https:') return url.href
  return url.protocol === 't3-thread:' && ['v1', 'v2'].includes(url.host) && url.pathname.length > 1
    && !url.search && !url.hash ? url.href : null
}

export const linkedSession = (row: DevThreadLink, machine: { id: string; label: string } | null) =>
  DevWorkSessionSchema.parse({
    id: row.id, source: 't3', role: row.role, title: row.title, state: row.state,
    waiting: row.waitingKind && row.waitingKind !== 'pending'
      ? { kind: row.waitingKind, answerableHere: false } : null,
    machine, provider: null, model: row.model?.slice(0, 120) ?? null,
    parentId: row.parentId,
    startedAt: row.startedAt.toISOString(), updatedAt: row.updatedAt.toISOString(), openUrl: row.openUrl,
      watchPath: null,
    organize: { ...DevSessionOrganizeStateSchema.safeParse(row.organizeState).data,
      canOrganize: false, supportsGroups: false, supportsArchive: false, ticketHold: null },
  })

const cursorOf = (value: string) => {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0 || String(n) !== value) throw new RangeError('Invalid timeline position')
  return n
}

type Page = Awaited<ReturnType<DevT3Client['read']>>

/** A group in a read is always current. A missing one may only mean that groups are off, so it decides nothing. */
export function observedT3Group(link: Partial<Pick<DevThreadLink, 'groupState'>>, { group, snoozed }: Page['thread']):
  DevT3GroupState | undefined {
  if (!group) return undefined
  const known = DevT3GroupStateSchema.safeParse(link.groupState).data
  const same = known && 'group' in known && known.group.id === group.id ? known : undefined
  const wake = snoozed && (same?.choice === 'grouped' ? same.wake : same?.asked)
  const checkedAt = wake && same?.choice === 'grouped' ? same.checkedAt : undefined
  return { choice: 'grouped', group, ...(same?.project ? { project: true } : {}), ...(wake ? { wake } : {}),
    ...(checkedAt ? { checkedAt } : {}) }
}

/**
 * The only write of a group decision that rests on a read. T3 Code does not move a thread's time for a group change, so
 * a slow read must not undo a decision made since: it only replaces the one it started from. The row's own time is the
 * thread's and orders its polls, so it stays.
 */
export async function saveT3GroupState(db: Prisma.TransactionClient,
  link: Pick<DevThreadLink, 'id' | 'environmentId' | 'threadId' | 'groupState'>, state: DevT3GroupState) {
  if (isDeepStrictEqual(link.groupState, state)) return
  const prior = link.groupState == null ? null : JSON.stringify(link.groupState)
  await db.$executeRaw`UPDATE dev_thread_links SET group_state = ${JSON.stringify(state)}::jsonb
    WHERE id = ${link.id}::uuid AND environment_id = ${link.environmentId}::uuid AND thread_id = ${link.threadId}
      AND group_state IS NOT DISTINCT FROM ${prior}::jsonb`
}

/** The client has already excluded activity inherited from other threads. */
export function observeDevThread(link: Pick<DevThreadLink, 'remoteProjectId'>
  & Partial<Pick<DevThreadLink, 'organizeState' | 'groupState'>>,
  page: Awaited<ReturnType<DevT3Client['read']>>) {
  if (page.thread.projectId !== link.remoteProjectId) throw new DevT3Error('invalid_response')
  const closed = page.thread.archived || page.thread.settled
  const waiting = !closed && page.thread.pendingRequestCount > 0
  const requests = waiting ? page.items.filter(i => ['waiting', 'pending'].includes(i.status)
    && ['approval_request', 'user_input_request', 'secret_request'].includes(i.type))
    .sort((a, b) => b.position - a.position) : []
  const pending = requests[0]
  const kind = pending?.type === 'approval_request' ? 'approval' : pending?.type === 'user_input_request'
    ? 'question' : pending?.type === 'secret_request' ? 'secret' : null
  const previous = DevSessionOrganizeStateSchema.safeParse('organizeState' in link ? link.organizeState : null).data
  const { archived, settled, settledAt, snoozed, snoozedUntil, pinned, group } = page.thread
  const organizeState = {
    archived, settled, settledAt: settledAt ?? null, snoozed: Boolean(snoozed), snoozedUntil: snoozedUntil ?? null,
    ...(pinned === undefined ? {} : { pinned }), group: group ?? null,
    archivedAt: archived ? previous?.archivedAt ?? page.thread.updatedAt : null,
  }
  const snapshot = { title: page.thread.title.slice(0, 300), organizeState,
    state: closed ? 'closed' : waiting ? 'waiting' : t3WorkInFlight(page.thread) ? 'working' : t3State(page.thread.status),
    waitingKind: waiting ? kind ?? 'pending' : null,
    // The thread's current settings can change between turns. Never overwrite the launch configuration.
    openUrl: publicThreadUrl(page.thread.link), updatedAt: new Date(page.thread.updatedAt), lastCheckedAt: new Date() }
  return { snapshot, groupState: observedT3Group(link, page.thread), requestIds: requests.map(item => item.itemId) }
}

/** Never infer permission to see a run from the thread header. Legacy ticket links
 * have no receipt for individual items and remain status-only. */
export async function ticketTimeline(db: PrismaClient, link: DevThreadLink,
  page: Awaited<ReturnType<DevT3Client['read']>>, visibleRuns?: Set<string>) {
  const writer = await db.devTicketWriter.findUnique({ where: { id: link.id },
    select: { sessionId: true, taskId: true, teamId: true, organizationId: true,
      turns: { select: { runId: true, requestKey: true, receipt: true } },
      coordination: { where: { OR: [{ kind: 'session' }, { status: 'delivered', runId: { not: null } }] },
        select: { id: true, kind: true, runId: true, lineage: true } } } })
  if (!writer) return { ...page, items: [], activeTurnVisible: false, latestTurnVisible: false,
    reviewerVisible: false, endedBeforeCancellation: null }
  if (writer.sessionId !== page.thread.threadId || writer.taskId !== link.taskId
    || writer.teamId !== link.teamId || writer.organizationId !== link.organizationId) {
    throw new DevT3Error('invalid_response')
  }
  const coordinated = writer.coordination.some(row => row.kind === 'session')
  const disclosures = new Map(writer.coordination.map(row => [row.id, row]))
  const allowed = new Set(writer.turns.filter(turn => {
    if (!coordinated) return isTicketAudienceLineage(z.object({ audience: z.unknown() })
      .safeParse(turn.receipt).data?.audience, link.projectId)
    const outgoing = disclosures.get(turn.requestKey)
    return outgoing?.runId === turn.runId && isTicketAudienceLineage(outgoing.lineage, link.projectId)
  }).map(turn => turn.runId))
  // Keep the visibility proof inside the poll. The timeline returned to the
  // ticket agent never includes a list of run IDs.
  if (visibleRuns) for (const id of allowed) visibleRuns.add(id)
  const owned = new Set(writer.turns.map(turn => turn.runId))
  const items = page.items.flatMap(item => {
    if (!item.runId || !owned.has(item.runId)) return []
    if (isRequestActivity(item.type) && (!coordinated || allowed.has(item.runId))) {
      // Legacy wakes still need request identity from a recorded run. Content never needs to travel with it.
      return [{ ...item, title: null, text: null, textTruncated: false }]
    }
    return allowed.has(item.runId) && !isQuestionToolActivity(item) ? [item] : []
  })
  // The reviewer can finish without T3 starting another turn. Check the
  // whole history window for held work that the header does not show.
  const t = page.thread
  const ended = t.activeRunId === null && !t.archived && !t.settled && !t.movedTo && !t.readOnly && !t3TurnBusy(t)
    && page.recentRuns?.every(r =>
      ['completed', 'cancelled', 'failed', 'interrupted', 'rolled_back'].includes(r.status))
    ? precedingWriter(t.latestRunId, page.recentRuns) : undefined
  return { ...page, thread: { ...page.thread, title: link.title }, items,
    endedBeforeCancellation: ended && allowed.has(ended.runId) ? ended.runId : null,
    reviewerVisible: !!page.thread.reviewerRunId && allowed.has(page.thread.reviewerRunId),
    latestTurnVisible: !!page.thread.latestRunId && allowed.has(page.thread.latestRunId),
    activeTurnVisible: !!page.thread.activeRunId && allowed.has(page.thread.activeRunId) }
}

/** Structural queue evidence only. It conveys no access to the active turn. */
export function unstartedBehindActive(page: Awaited<ReturnType<DevT3Client['read']>>) {
  const { activeRunId, latestRunId } = page.thread
  return !!activeRunId && !!latestRunId && activeRunId !== latestRunId && !!page.recentRuns?.some(r =>
    r.runId === latestRunId && (r.status === 'queued' || r.status === 'cancelled') && r.startedAt === null)
}

// T3's newest run can be an unstarted message behind the running writer.
// A cancelled queue can also hide a waiting writer. Only observe that
// writer's reviewers. Do not replace latestRunId or grant a new active turn.
export function queuedBehindWriter(page: Awaited<ReturnType<typeof ticketTimeline>>, runId: string | null) {
  const t = page.thread
  if (!runId || !t.latestRunId || t.latestRunId === runId || t.archived || t.settled || t.movedTo) return false
  if (t.activeRunId === null) return page.reviewerVisible && t.reviewerRunId === runId
  return page.activeTurnVisible && t.activeRunId === runId && unstartedBehindActive(page)
}

// Never answer a superseding run or a hidden turn. A proven unstarted follow-up
// does not supersede a request on the visible, still-running writer.
export function activeTicketTurn(page: Awaited<ReturnType<typeof ticketTimeline>>, runId: string | null) {
  const t = page.thread
  return !!runId && page.activeTurnVisible && t.activeRunId === runId && !t.archived && !t.settled
    && !t.movedTo && (t.latestRunId === runId || queuedBehindWriter(page, runId))
}

// A waiting turn can still hold a pending request after T3 clears activeRunId.
// Terminal turns (completed/failed/cancelled/interrupted/rolled_back) are not waiting.
export function waitingTicketTurn(page: Awaited<ReturnType<typeof ticketTimeline>>, runId: string | null) {
  if (activeTicketTurn(page, runId)) return true
  const t = page.thread
  return !!runId && page.latestTurnVisible && !t.activeRunId && t.latestRunId === runId
    && t.status === 'waiting' && t.pendingRequestCount > 0 && !t.archived && !t.settled && !t.movedTo
}

// A zero parent count says nothing about delegated reviewers. Use the same visibility
// fence on agent reads and event delivery. A bounded scan can prove presence only.
export async function ticketChildApprovals(client: DevT3Client, page: Awaited<ReturnType<typeof ticketTimeline>>,
  lastRunId: string | null, incomplete?: () => void, remember?: (id: string) => void) {
  const t = page.thread
  if (!lastRunId || t.archived || t.settled || t.movedTo
    || (t.latestRunId !== lastRunId && !queuedBehindWriter(page, lastRunId))) return []
  const prior = page.reviewerVisible && t.reviewerRunId === lastRunId && t.activeRunId === null
  const supervising = t.activeRunId ? page.activeTurnVisible && t.activeRunId === lastRunId
    : prior || page.latestTurnVisible && (t.pendingBackgroundTasks || t.blockedOnThreadWait)
  const parent = prior ? { ...t, latestRunId: lastRunId } : t
  return supervising ? client.childApprovalKeys(parent, incomplete, remember).catch(() => {
    incomplete?.()
    return []
  }) : []
}

const isRequestActivity = (type: string) => ['approval_request', 'user_input_request', 'secret_request'].includes(type)

// Stock T3 projects the tool identity as the first JSON property, before input and output.
function isQuestionToolActivity(item: { type: string; text: string | null }) {
  return item.type === 'dynamic_tool' && /^\s*\{\s*"toolName"\s*:\s*"AskUserQuestion"\s*[,}]/u.test(item.text ?? '')
}

export const ticketAudienceLineage = z.object({
  basis: z.array(z.object({ scopeType: z.string(), scopeId: z.string() })),
  privateSources: z.array(z.object({ sourceChannelId: z.string(), sourceAuthorUserId: z.string().nullable() })),
  delegationIds: z.array(z.string().uuid()),
})

export function isTicketAudienceLineage(value: unknown, projectId: string) {
  const lineage = ticketAudienceLineage.safeParse(value)
  return lineage.success && !lineage.data.privateSources.length
    && lineage.data.basis.every(scope => scope.scopeType === 'project' && scope.scopeId === projectId)
}

export async function linkedThreadLog(prisma: PrismaClient, client: DevT3Client, link: DevThreadLink,
  query: DevSessionLogQuery, machine: { id: string; label: string } | null,
  verify?: (page: Awaited<ReturnType<typeof ticketTimeline>>) => Promise<void>): Promise<DevSessionLog> {
  if (!link.threadId || (query.before !== undefined
    && query.after !== undefined)) throw new RangeError('Invalid thread page')
  const page = await ticketTimeline(prisma, link, await client.read(link.threadId, {
    limit: Math.min(query.limit, 100),
    ...(query.after !== undefined ? { afterPosition: cursorOf(query.after) }
      : { beforePosition: query.before === undefined ? Number.MAX_SAFE_INTEGER : cursorOf(query.before) }),
  }))
  await verify?.(page)
  const { snapshot, groupState } = observeDevThread(link, page)
  await prisma.devThreadLink.updateMany({ where: { id: link.id, threadId: link.threadId,
    updatedAt: link.updatedAt }, data: snapshot })
  if (groupState) await saveT3GroupState(prisma, link, groupState)
  const current = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
  return { session: linkedSession(current, machine), olderCursor: page.earlierPosition?.toString() ?? null,
    newestCursor: page.nextPosition?.toString() ?? query.after ?? null,
    entries: page.items.map(item => {
      // The display key is bounded by DevLogEntrySchema. Retain the exact
      // activity identity for verification and deduplication above.
      const id = item.itemId.length <= 200 ? item.itemId
        : 'activity:' + createHash('sha256').update(item.itemId).digest('hex')
      if (isRequestActivity(item.type)) {
        return { id, at: item.updatedAt, kind: 'status' as const, text: '',
          truncated: false, tool: null }
      }
      const kind = item.type === 'assistant_message' ? 'assistant' : item.type === 'user_message' ? 'user'
        : ['command_execution', 'tool_call', 'mcp_tool_call'].includes(item.type) ? 'tool' : 'status'
      return { id, at: item.updatedAt, kind, text: item.text ?? item.title?.slice(0, 20_000) ?? '',
        truncated: item.textTruncated, tool: kind === 'tool' ? { name: (item.title ?? item.type).slice(0, 200),
          output: item.text, status: item.status === 'completed' ? 'succeeded' : item.status === 'failed' ? 'failed'
            : item.status === 'running' ? 'running' : null } : null }
    }) }
}
