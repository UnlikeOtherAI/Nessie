import type { PrismaClient } from '@prisma/client'

export async function bindFixtureDevHost(db: PrismaClient, environmentId: string, machineId: string) {
  const env = await db.devEnvironment.findUniqueOrThrow({ where: { id: environmentId } })
  const instance = await db.mcpServerInstance.findUniqueOrThrow({ where: { id: env.instanceId! } })
  const host = `t3-${machineId}.example.test`
  const now = new Date()
  await db.executor.update({ where: { id: machineId }, data: {
    scopeKind: 'private', pairingOwnerUserId: instance.installedBy, lastSeenAt: now,
    t3ConnectHost: host, t3ConnectObservedAt: now,
  } })
  await db.mcpServerInstance.update({ where: { id: instance.id }, data: {
    transportConfig: { transport: 'http', url: `https://${host}/mcp` },
  } })
  await db.devEnvironment.update({ where: { id: environmentId }, data: { machineId } })
}
