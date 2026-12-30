import { randomUUID } from 'node:crypto'
import { isTicketAudienceLineage, t3TurnBusy, type DevT3Client } from '@nessie/mcp-manage'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { TicketWriter } from './dev-ticket-writer.js'
import { digest } from './dev-ticket-workspace.js'

export type Page = Awaited<ReturnType<DevT3Client['read']>>
// Tool output redacts high-entropy digests. Give the agent a stable UUIDv8
// identifier for this exact observation, never the internal fingerprint.
// Resolve it against fresh authorized candidates. Only the full fingerprint
// participates in locks, comparisons, handoffs and settlement receipts.
export const importReference = (token: string) => digest(['ticket-import-reference-v1', token]).slice(0, 32)
  .replace(/^(........)(....).(...).(...)(............)$/u, '$1-$2-8$3-a$4-$5')

type Header = Page['thread']
type Item = Page['items'][number]
export const identity = (t: Header) => digest([t.threadId, t.projectId, t.branch ?? null, t.worktreePath ?? null,
  t.latestRunId ?? null, t.providerInstanceId, t.model, t.movedTo?.environmentId ?? null, t.movedTo?.threadId ?? null])
export const pullLinks = (t: Header) => digest((t.pullRequests ?? []).map(p => [p.url, p.state ?? null]).sort())
const activeRunStatuses = ['preparing', 'queued', 'starting', 'running', 'waiting']

// A queued follow-up may not yet be reflected in the header. An earlier,
// cancelled request with no start time is terminal and must not hold later runs.
export const pendingRun = (page: Page) => !!page.recentRuns?.some(r =>
  activeRunStatuses.includes(r.status)
  || r.runId === page.thread.latestRunId && !r.startedAt)

// A thread whose latest run was cancelled before starting is terminal when the
// header also reports cancelled with no active run and no other run is active.
// Use only on import-scan, organize, and archive-retirement checks; keep
// `pendingRun` / `idlePage` strict where a started or completed turn is required.
export const busyOrPendingRun = (page: Page) => {
  const { thread } = page
  if (t3TurnBusy(thread)) return true
  const runs = page.recentRuns
  if (!runs?.length) return false
  const latestMatches = runs.filter(r => r.runId === thread.latestRunId)
  return runs.some(r => activeRunStatuses.includes(r.status)
    || (r.runId === thread.latestRunId && !r.startedAt
      && !(latestMatches.length === 1 && r.status === 'cancelled'
        && thread.status === 'cancelled' && thread.activeRunId === null)))
}
// A missing run list cannot rule out a queued turn. Require the recorded
// latest run as well as the idle header before reporting either end idle.
export const observedRun = (page: Page) => page.thread.activeRunId === null
  && page.recentRuns?.some(run => run.runId === page.thread.latestRunId && run.startedAt)

export const idlePage = (page: Page) => !page.thread.archived && inactivePage(page)
export const inactivePage = (page: Page) => !pendingRun(page) && idle(page.thread)
const idle = (t: Header) => t.activeRunId === null && !t3TurnBusy(t) && !t.readOnly
  && !t.movedTo && !t.snoozed
  && !!t.latestRunId && !!t.worktreePath && !t.parentThreadId && ['idle', 'completed'].includes(t.status)

const receipt = z.object({ audience: z.unknown(), launch: z.boolean().optional(), mode: z.string().optional(),
  environmentId: z.string().optional(), t3ProjectId: z.string().optional() })

// Native imports copy messages as run-less server records. A pasted launch message, an
// ordinary user turn or an agent-supplied title cannot stand in for the import records.
export function matchesImportedLaunch(id: string, source: Item[], target: Item[]) {
  const [launch, reply] = source
  if (!/^thread:import:[a-f0-9]{32}$/.test(id) || !launch?.runId || launch.position !== 0
    || launch.type !== 'user_message' || launch.createdBy !== 'agent' || launch.creationSource !== 'mcp'
    || reply?.type !== 'assistant_message' || reply.runId !== launch.runId) return false
  return [launch, reply].every((original, i) => {
    const copy = target[i]
    return !!original.text && !original.textTruncated && !!copy && !copy.runId && copy.position === i
      && copy.creationSource === 'server' && copy.sourceThreadId === id && copy.type === original.type
      && copy.messageId === id + ':' + String(i).padStart(6, '0')
      && copy.itemId === 'thread-import:v1:turn-item:' + copy.messageId
      && !copy.textTruncated && copy.text === original.text
      && (i !== 0 || copy.updatedAt === original.updatedAt)
  })
}

async function messages(client: DevT3Client, target: Header) {
  const items: Item[] = []
  let cursor = -1
  for (let i = 0; ; i++) {
    if (i >= 40) return
    const page = await client.read(target.threadId, { messages: true, afterPosition: cursor, limit: 100 }, 50)
    if (identity(page.thread) !== identity(target)) return
    items.push(...page.items)
    if (!page.hasMore) break
    if (page.nextPosition === null || page.nextPosition <= cursor) return
    cursor = page.nextPosition
  }
  return items
}

export async function importProof(db: PrismaClient, writer: TicketWriter,
  sourceClient: DevT3Client, source: Header, client: DevT3Client, target: Header, remoteId: string) {
  if (source.threadId !== writer.sessionId || source.projectId !== writer.intent.t3ProjectId
    || source.branch !== writer.branch || !source.worktreePath || source.worktreePath !== writer.worktree
    || !source.latestRunId || t3TurnBusy(source)
    || target.threadId === source.threadId || target.branch !== writer.branch || !target.worktreePath
    || target.parentThreadId || target.archived || target.movedTo || target.readOnly || !target.latestRunId) return
  const turns = await db.devTicketTurn.findMany({ where: { writerId: writer.id },
    select: { runId: true, receipt: true } })
  const records = turns.map(t => ({ runId: t.runId, data: receipt.safeParse(t.receipt).data }))
  const last = records.find(t => t.runId === writer.lastRunId)
  if (!last) return
  // If T3 advanced just before archival, require the old recorded run and the new last
  // run in the same immutable source history. The new continuation receives no audience.
  const advanced = source.latestRunId !== writer.lastRunId
  let history: Item[] | undefined
  if (advanced) {
    if (!writer.lastRunId || writer.withdrawnAt) return
    history = await messages(sourceClient, source)
    const runs = history?.flatMap(i => i.runId ?? [])
    if (!runs?.includes(writer.lastRunId) || runs.at(-1) !== source.latestRunId) return
  }
  const direct = !!source.movedTo
  if (source.movedTo) {
    if (source.movedTo.threadId !== target.threadId || source.movedTo.environmentId !== remoteId) return
  } else {
    if (!source.archived || !target.threadId.startsWith('thread:import:')) return
    const first = await sourceClient.read(source.threadId, { messages: true, afterPosition: -1, limit: 2 })
    if (identity(first.thread) !== identity(source) || !first.thread.archived
      || !records.some(t => t.runId === first.items[0]?.runId && t.data
        && (t.data.launch || (t.data.mode === 'transferred' && t.data.environmentId === writer.intent.environmentId
          && t.data.t3ProjectId === source.projectId))
        && isTicketAudienceLineage(t.data.audience, writer.projectId))) return
    const copied = await client.read(target.threadId, { messages: true, afterPosition: -1, limit: 2 })
    if (identity(copied.thread) !== identity(target)
      || !matchesImportedLaunch(target.threadId, first.items, copied.items)) return
  }
  // Read from the beginning so a private message outside the last page cannot be missed.
  // Do not transfer audience to a new run merely because its ordinal resembles an old one.
  const items = await messages(client, target)
  if (!items) return
  const order = new Set(items.flatMap(i => i.runId ?? []))
  if (items.some(i => i.sourceThreadId !== target.threadId || i.visibility !== 'local')
    || [...order].at(-1) !== target.latestRunId || [...order].some(id => records.some(t => t.runId === id))) return
  const divider = target.threadId + ':continue'
  const moved = (i: Item) => i.messageId === divider && i.createdBy === 'agent' && i.creationSource === 'mcp'
  if (!direct && !items.some(i => i.type === 'user_message' && i.runId && moved(i))) return
  if (items.some(i => !i.runId && i.type === 'user_message' && i.creationSource !== 'server')) return
  // Server-cloned messages have no run IDs. Do not give the continuation a project audience
  // if any of the original inputs lacked one, or if the cloned input order changed.
  const copiedInputs = items.filter(i => !i.runId && i.type === 'user_message')
  let shareable = true
  if (copiedInputs.length) {
    history ??= await messages(sourceClient, source)
    const inputs = history?.filter(i => i.type === 'user_message')
    // The launch pair was compared in full above. Never grant visibility on matching prefixes.
    // A missing audience or a second import with run-less history still permits identity-only recovery.
    shareable = !!inputs && inputs.length === copiedInputs.length && inputs.every((i, n) => {
      const copy = copiedInputs[n]!
      const exact = !direct && n === 0 || (!i.textTruncated && !copy.textTruncated && !!i.text && i.text === copy.text)
      return exact && i.sourceThreadId === source.threadId && i.visibility === 'local'
        && i.runId && records.some(t => t.runId === i.runId
          && isTicketAudienceLineage(t.data?.audience, writer.projectId))
    })
  }
  const written = new Set(items.filter(i => i.type === 'user_message' && !moved(i)).map(i => i.runId))
  let audience = !writer.pendingTurn && !advanced && shareable
    && isTicketAudienceLineage(last.data?.audience, writer.projectId)
    ? last.data!.audience as Prisma.InputJsonValue : undefined
  const rows: Prisma.DevTicketTurnCreateManyInput[] = []
  const visible = new Set<string>()
  for (const runId of order) {
    if (written.has(runId)) audience = undefined
    if (audience) visible.add(runId)
    rows.push({ writerId: writer.id, requestKey: randomUUID(), digest: digest({ runId }), runId,
      receipt: { continued: true, ...(audience ? { audience } : {}) } })
  }
  const work = items.filter(i => i.type === 'assistant_message' && i.runId && visible.has(i.runId))
    .slice(-5).map(i => i.position)
  return { rows, visible, work }
}
