import type { Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { lockedDevPlacement, recordDevAdmission } from './dev-ticket-admission.js'
import { DevPlatformSchema } from '@nessie/schemas'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { verifiedDevEnvironmentMachine } from './dev-environment-machine.js'
import { devHostTelemetry, devMachineAdmission, devRunningCount, readDevHardware } from './dev-machine-state.js'

/** The caller holds the environment row and creates or reactivates its receipt in this transaction. */
export async function devThreadAdmission(tx: Prisma.TransactionClient, encryption: EncryptionKeyRingInput | undefined,
  env: { machineId: string | null; teamId: string; organizationId: string; instanceId?: string | null }, taskId: string,
  ownerUserId: string | null, existing?: { id: string; active: boolean; settledMove?: 'origin' | 'destination' },
  options?: { ignorePlacement?: boolean; requireLiveEndpoint?: boolean }) {
  const id = env.machineId
  if (id) await tx.$queryRaw`SELECT id FROM executors WHERE id = ${id}::uuid FOR NO KEY UPDATE`
  const placement = await lockedDevPlacement(tx, taskId)
  if (!id) {
    if (placement?.pinnedMachineId) return 'pinned_elsewhere'
    return placement?.platform ? 'no_machine' : null
  }
  const machine = await tx.executor.findFirst({ where: { id, organizationId: env.organizationId, removedAt: null,
    AND: [await executorInSelectedTeamWhere(tx, env)] } })
  if (!machine) return 'no_access'
  const now = new Date()
  const requireLive = options?.requireLiveEndpoint ?? true
  if (!env.instanceId || !await verifiedDevEnvironmentMachine(tx, env, env.instanceId, id, now, { requireLive })) {
    return 'no_access'
  }
  if (machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now)) return 'work_paused'
  // Only the destination of an already settled move needs to match the
  // new Computer and platform. The origin can only retire its existing turn.
  const required = existing?.settledMove === 'origin' || options?.ignorePlacement ? null : placement
  if (required?.pinnedMachineId && required.pinnedMachineId !== id) return 'pinned_elsewhere'
  if (!encryption) throw new Error('Machine capacity is unavailable.')
  const hardware = readDevHardware(machine, encryption)
  if (required?.platform && required.platform !== hardware.platform) return 'platform_mismatch'
  const observed = devHostTelemetry(machine, hardware, now)
  const count = existing?.settledMove ? 0 : await devRunningCount(tx, id, undefined, existing?.id, observed)
  return devMachineAdmission(machine, hardware, 'sessions', count,
    ownerUserId !== null && ownerUserId === machine.pairingOwnerUserId, now,
    DevPlatformSchema.nullable().parse(required?.platform ?? null)).reason
}

export async function reserveDevThread(db: PrismaClient, encryption: EncryptionKeyRingInput | undefined,
  environment: { id: string; organizationId: string; teamId: string; instanceId: string },
  ownerUserId: string | null, data: Prisma.DevThreadLinkCreateInput,
  reserve?: (tx: Prisma.TransactionClient, linkId: string, machineId: string | null) => Promise<void>) {
  const { environmentId, taskId, requestKey } = data
  if (environment.id !== environmentId || environment.teamId !== data.teamId
    || environment.organizationId !== data.organizationId) throw new Error('No access to this ticket thread.')
  const result = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${environment.id}::uuid FOR UPDATE`
    const env = await tx.devEnvironment.findFirstOrThrow({ where: environment })
    const prior = await tx.devThreadLink.findUnique({ where: { environmentId_taskId_requestKey: {
      environmentId, taskId, requestKey,
    } } })
    if (prior && prior.requestDigest !== data.requestDigest) throw new Error('Launch key belongs to another request.')
    const reason = await devThreadAdmission(tx, encryption, env, taskId, ownerUserId,
      prior ? { id: prior.id, active: !!prior.threadId } : undefined)
    if (reason || !prior) await recordDevAdmission(tx, taskId, reason)
    if (reason) return { reason }
    const link = prior ?? await tx.devThreadLink.create({ data })
    await reserve?.(tx, link.id, env.machineId)
    return { link }
  })
  if (!result.link) throw new Error(result.reason)
  return result.link
}
