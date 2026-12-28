import type { DevThreadLink, PrismaClient } from '@prisma/client'
import type { DevT3Client } from '@nessie/mcp-manage'
import type { TicketWriter } from '../run/dev-ticket-writer.js'
import { sessionHistoryKey } from './ticket-session-history.js'

// This cache only paces a read. A restart repeats the scan. The database holds
// the verified edges and their unique keys, never the directory or turn text.
const scans = new Map<string, { cursor: number; due: number }>()

export async function priorTicketChildren(db: PrismaClient, client: DevT3Client, writer: TicketWriter,
  link: DevThreadLink, parent: Awaited<ReturnType<DevT3Client['read']>>['thread'], allowed: Set<string>) {
  if (!allowed.size || !link.threadId || link.threadId !== parent.threadId || link.remoteProjectId !== parent.projectId
    || parent.movedTo || writer.sessionId !== parent.threadId || writer.lastRunId !== parent.latestRunId) return
  const env = await db.devEnvironment.findFirst({ where: {
    id: link.environmentId, organizationId: writer.organizationId, teamId: writer.teamId, machineId: writer.machineId,
    instanceId: writer.intent.instanceId,
  }, select: { remoteEnvironmentId: true } })
  const remote = env?.remoteEnvironmentId
  if (!remote) return
  const keyFor = (id: string) => sessionHistoryKey(writer, remote, link.remoteProjectId, id)
  const key = writer.id + ':' + keyFor(link.threadId)
  const previous = scans.get(key)
  if (previous && previous.due > Date.now()) return
  const lease = { cursor: previous?.cursor ?? 0, due: Date.now() + 30_000 }
  if (!previous && scans.size >= 2048) scans.delete(scans.keys().next().value!)
  scans.set(key, lease)
  const page = await client.priorTicketChildren(parent, lease.cursor, allowed, async ids => {
    const rows = await db.devTicketSessionHistory.findMany({ where: {
      taskId: writer.taskId, sessionKey: { in: ids.map(keyFor) },
    }, select: { sessionKey: true } })
    const known = new Set(rows.map(row => row.sessionKey))
    return new Set(ids.filter(id => known.has(keyFor(id))))
  })
  return { remote, children: page.children, commit() {
    if (scans.get(key) === lease) scans.set(key, { cursor: page.next ?? 0,
      due: Date.now() + (page.next === null ? 3_600_000 : 10_000) })
  } }
}
