import type { DevEnvironment, DevThreadLink, PrismaClient } from '@prisma/client'
import { DevT3Error, devT3Connection, linkedThreadLog, type SecretResolver } from '@nessie/mcp-manage'

/** A page read samples the least recently checked, readable links. A slow environment
 * occupies one slot for 30 seconds across API replicas. Ticket activity keeps its own time. */
export async function refreshDevThreads(prisma: PrismaClient, resolver: SecretResolver, links: DevThreadLink[],
  environments: DevEnvironment[]) {
  const now = new Date()
  const instances = new Map(environments.map(env => [env.id, env.instanceId]))
  const due = links.filter(link => link.threadId && instances.get(link.environmentId)
    && (!link.lastCheckedAt || now.getTime() - link.lastCheckedAt.getTime() >= 30_000))
    .sort((a, b) => (a.lastCheckedAt?.getTime() ?? 0) - (b.lastCheckedAt?.getTime() ?? 0)
      || a.id.localeCompare(b.id)).slice(0, 4)
  const updated = new Map<string, DevThreadLink>()
  await Promise.all(due.map(async link => {
    const claim = await prisma.devThreadLink.updateMany({ where: { id: link.id, lastCheckedAt: link.lastCheckedAt,
      updatedAt: link.updatedAt }, data: { lastCheckedAt: now, updatedAt: link.updatedAt } })
    if (!claim.count) return
    try {
      const { client } = await devT3Connection(prisma, resolver, link.organizationId,
        instances.get(link.environmentId)!, null)
      await linkedThreadLog(prisma, client, link, { limit: 8 }, null)
      updated.set(link.id, await prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } }))
    } catch (error) {
      // Keep the ticket and its last state. The environment and log expose the connection failure.
      if (!(error instanceof DevT3Error)) throw error
    }
  }))
  return links.map(link => updated.get(link.id) ?? link)
}
