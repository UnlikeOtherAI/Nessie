import type { PrismaClient } from '@prisma/client'
import { listExecutorHostSessions, ticketWorkSessionOriginsOf } from '@nessie/executor-manage'
import { isUuid } from '@nessie/team-admin'
import { DevSessionStateSchema, type AuthorizedActionContext, type DevWorkSession } from '@nessie/schemas'

type Report = Awaited<ReturnType<typeof listExecutorHostSessions>>['data'][number]

function nativeSession(report: Report): DevWorkSession {
  const kind = report.pending?.kind
  return { id: report.sessionId, source: 'native', role: 'implementer', title: report.title,
    state: report.status === 'waiting_for_input' ? 'waiting' : report.status === 'interrupted'
      ? 'idle' : DevSessionStateSchema.safeParse(report.status).data ?? 'unknown',
    waiting: kind === 'approval' || kind === 'question' || kind === 'secret'
      ? { kind, answerableHere: !report.shared && report.pending?.answerable === true } : null,
    machine: { id: report.executorId, label: report.executorLabel }, provider: report.agent, model: null,
      parentId: null,
    startedAt: null, updatedAt: report.updatedAt, openUrl: null,
    watchPath: `/dev/${report.executorId}/${encodeURIComponent(report.sessionId)}` }
}

export async function loadNativeDevSessions(
  prisma: PrismaClient, actor: AuthorizedActionContext, ticketSessionIds?: string[],
) {
  const readable = new Map<string, DevWorkSession>()
  const other: DevWorkSession[] = []
  const sessionIds = ticketSessionIds && [...new Set(ticketSessionIds.filter(isUuid))]
  if (sessionIds?.length === 0) return { readable, other }
  let cursor: string | undefined
  do {
    const page = await listExecutorHostSessions(prisma, actor, undefined, {
      cursor, limit: 100, includeTotal: false, sessionIds,
    })
    const ids = page.data.map(x => x.sessionId)
    const work = ids.length ? await prisma.agentTicketWork.findMany({
      where: { organizationId: actor.tenant.organizationId,
      sessionIds: { hasSome: ids } }, select: { sessionIds: true, executorId: true, sessionOrigins: true } }) : []
    const attached = new Set(work.flatMap(w => {
      const origins = ticketWorkSessionOriginsOf(w.sessionOrigins)
      return w.sessionIds.map(id => (origins[id]?.executorId ?? w.executorId ?? '') + '/' + id)
    }))
    for (const row of page.data) {
      const session = nativeSession(row)
      const key = row.executorId + '/' + row.sessionId
      if (attached.has(key) || attached.has('/' + row.sessionId)) readable.set(key, session)
      else if (!row.shared && other.length < 100) other.push(session)
    }
    cursor = page.meta.nextCursor ?? undefined
  } while (cursor)
  return { readable, other }
}
