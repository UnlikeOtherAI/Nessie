import type { PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { encryptExecutorCommandJson } from '../../../packages/executor-manage/src/executor-command-codec.js'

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

export function accountSample(remote: string, at: Date) {
  const capturedAt = at.toISOString()
  const reading = (instance: string, remainingPercent: number, group = 0) => ({
    providerKey: createHash('sha256').update(JSON.stringify(['codex', remote + ':' + instance])).digest('hex'),
    remainingPercent, comparableGroup: group, checkedAt: capturedAt, expiresAt: new Date(at.getTime() + 240_000).toISOString(),
  })
  const data = (t3Allowances: ReturnType<typeof reading>[]) => ({
    monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
      capturedAt, cpu: 96, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30, cores: 12,
      os: 'linux', processor: 'fixture', gpu: null, history: [], processes: [],
      diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 20, subscriptions: [],
    }),
    devMonitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
      capturedAt, activeT3Sessions: 0, toolchain: {}, t3Allowances,
    }),
  })
  return { reading, data }
}
