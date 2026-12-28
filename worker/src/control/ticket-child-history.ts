import type { DevThreadLink, PrismaClient } from '@prisma/client'
import type { DevT3Client } from '@nessie/mcp-manage'
import { z } from 'zod'
import type { TicketWriter } from '../run/dev-ticket-writer.js'
import { sessionHistoryKey } from './ticket-session-history.js'

// A single link claim fences the checkpoint and the edges in the same
// transaction. This position never proves membership or grants access.
const checkpoint = z.object({ parent: z.string(), cursor: z.number().int().nonnegative(), due: z.number().int() })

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
  const key = keyFor(link.threadId)
  const parsed = checkpoint.safeParse(link.ticketHistoryScan)
  const previous = parsed.success && parsed.data.parent === key ? parsed.data : undefined
  if (previous && previous.due > Date.now()) return
  const page = await client.priorTicketChildren(parent, previous?.cursor ?? 0, allowed, async ids => {
    const rows = await db.devTicketSessionHistory.findMany({ where: {
      taskId: writer.taskId, sessionKey: { in: ids.map(keyFor) },
    }, select: { sessionKey: true } })
    const known = new Set(rows.map(row => row.sessionKey))
    return new Set(ids.filter(id => known.has(keyFor(id))))
  })
  return { remote, children: page.children, checkpoint: {
    parent: key, cursor: page.next ?? 0, due: Date.now() + (page.next === null ? 3_600_000 : 10_000),
  } }
}
