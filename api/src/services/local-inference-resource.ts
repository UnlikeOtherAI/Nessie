import type { Prisma } from '@prisma/client'
import { ExecutorInferenceSourceSchema, sameExecutorInferenceSource, type LocalInferenceResourceControl,
  type LocalInferenceResourceAttachment } from '@nessie/schemas'
import { consumeLocalInferenceEnrollment, type PreparedLocalInferenceEnrollment } from './local-inference-enrollment.js'
import { localInferenceHostTeamScope } from './local-inference-team-scope.js'
import { verifyLocalInferenceResourceAttachment } from '@nessie/local-inference-host'

/**
 * How many turns a new pool takes at once. Every source has a pool of its own,
 * so sources never wait for each other; this is how many turns one source runs
 * side by side.
 *
 * - A Claude Code or Codex account: 4. Each turn is its own CLI process in its
 *   own folder.
 * - A ChatGPT plan: 2. The computer keeps at most four unsettled turns of a
 *   plan, so two running and two reporting is its ceiling.
 * - The computer's model servers: 1. They share one GPU until their owner
 *   says otherwise (`setLocalInferenceResourceCapacity`, up to 16).
 */
export const startingLocalInferenceCapacity = (
  role: string, source: { kind: string },
): number => role === 'local_cli' ? 4 : source.kind === 'chatgpt' ? 2 : 1

export const resourceControl = (resource: {
  id: string; capacity: number; controlRevision: number; pausedAt: Date | null; healthReason: string | null
  inferenceSource?: unknown
}): LocalInferenceResourceControl => ({
  ...(resource.inferenceSource
    ? { inferenceSource: ExecutorInferenceSourceSchema.parse(resource.inferenceSource) } : {}),
  capacity: resource.capacity, controlRevision: resource.controlRevision,
  healthReason: resource.healthReason === 'termination_uncertain' ? 'termination_uncertain' : null,
  paused: resource.pausedAt !== null, resourceId: resource.id,
})

/** Both transport authority and the shared coordinator key must prove enrollment. */
export const attachLocalInferenceResource = async (
  tx: Prisma.TransactionClient,
  input: {
    attachment: LocalInferenceResourceAttachment
    host: { id: string; organizationId: string; custodianUserId: string; connectionEpoch: number }
    controlRevision: number
    paused: boolean
    healthReason: 'termination_uncertain' | null
    action?: 'pause' | 'resume'
    enrollment?: PreparedLocalInferenceEnrollment
  },
): Promise<LocalInferenceResourceControl | null> => {
  const proof = input.attachment
  const source = proof.inferenceSource ?? { kind: 'local_weights' as const }
  if (proof.hostId !== input.host.id || proof.organizationId !== input.host.organizationId
    || proof.connectionEpoch !== String(input.host.connectionEpoch)) return null
  const fingerprint = verifyLocalInferenceResourceAttachment(proof)
  if (!fingerprint) return null
  const lockKey = `local-inference-resource:${fingerprint}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}::text, 0))`
  let resource = await tx.localInferenceResource.findUnique({ where: { publicKeyFingerprint: fingerprint } })
  if (resource && resource.custodianUserId !== input.host.custodianUserId) return null
  const enrolled = input.enrollment
    ? await consumeLocalInferenceEnrollment(tx, input.enrollment, input.host) : false
  if (input.enrollment && !enrolled) return null
  // Creation provenance is never an implicit grant to another organisation.
  if (resource && resource.organizationId !== input.host.organizationId && !enrolled) return null
  const host = await tx.localInferenceHost.findUnique({
    where: { id: input.host.id },
    select: { inferenceResourceId: true, pausedAt: true, role: true, personalProfileId: true, transport: true },
  })
  if (!host) return null
  if (source.kind === 'chatgpt' ? host.role !== 'chatgpt' || host.transport !== 'executor'
    || host.personalProfileId !== source.profileId : host.role === 'chatgpt') return null
  const storedSource = resource?.inferenceSource
    ? ExecutorInferenceSourceSchema.safeParse(resource.inferenceSource) : null
  if (resource && (storedSource && !storedSource.success
    || !sameExecutorInferenceSource(storedSource?.success ? storedSource.data : undefined, source))) return null
  // A new cloud generation has independent capacity; outstanding old admissions
  // remain on their original resource. The physical host can never be moved.
  if (host.inferenceResourceId && host.inferenceResourceId !== resource?.id && source.kind !== 'chatgpt') return null
  if (host.role === 'local_weights') {
    const existing = await tx.localInferenceResourceEnrollment.findUnique({ where: { hostId: input.host.id } })
    if (existing && (existing.resourceId !== resource?.id || existing.organizationId !== input.host.organizationId
      || existing.custodianUserId !== input.host.custodianUserId)) return null
  }
  if (!resource) {
    resource = await tx.localInferenceResource.create({
      data: {
        custodianUserId: input.host.custodianUserId, organizationId: input.host.organizationId,
        publicKey: proof.publicKey, publicKeyFingerprint: fingerprint,
        ...(source.kind === 'chatgpt' ? { inferenceSource: source } : {}),
        capacity: startingLocalInferenceCapacity(host.role, source),
        pausedAt: input.paused || host.pausedAt ? new Date() : null, healthReason: input.healthReason,
      },
    })
  } else {
    await tx.$queryRaw`SELECT id FROM local_inference_resources WHERE id = ${resource.id}::uuid FOR UPDATE`
    resource = await tx.localInferenceResource.findUniqueOrThrow({ where: { id: resource.id } })
    const pause = input.action === 'pause'
      || input.paused && input.controlRevision === resource.controlRevision && resource.pausedAt === null
    const resume = input.action === 'resume'
    if (pause || resume || input.healthReason) {
      resource = await tx.localInferenceResource.update({
        where: { id: resource.id },
        data: {
          ...(pause || resume ? { pausedAt: pause ? new Date() : null, controlRevision: { increment: 1 } } : {}),
          ...(input.healthReason ? { healthReason: input.healthReason } : {}),
        },
      })
    }
  }
  if (host.role === 'local_weights') {
    await tx.localInferenceResourceEnrollment.upsert({ where: { hostId: input.host.id }, update: {},
      create: { hostId: input.host.id, resourceId: resource.id, organizationId: input.host.organizationId,
        custodianUserId: input.host.custodianUserId } })
  }
  await tx.localInferenceHost.update({
    where: { id: input.host.id }, data: { inferenceResourceId: resource.id, pausedAt: resource.pausedAt },
  })
  await tx.localInferenceHost.updateMany({
    where: { inferenceResourceId: resource.id }, data: { pausedAt: resource.pausedAt },
  })
  return resourceControl(resource)
}

export const controlLocalInferenceResource = async (
  tx: Prisma.TransactionClient,
  input: { hostId: string; organizationId: string; custodianUserId: string; action: 'pause' | 'resume'; teamId?: string | null },
): Promise<boolean> => {
  const teamScope = input.teamId
    ? [await localInferenceHostTeamScope(tx, input.organizationId, input.teamId)]
    : []
  const host = await tx.localInferenceHost.findFirst({
    where: {
      id: input.hostId, organizationId: input.organizationId, custodianUserId: input.custodianUserId, revokedAt: null,
      ...(teamScope.length ? { AND: teamScope } : {}),
    },
    select: { inferenceResourceId: true },
  })
  if (!host) return false
  const pausedAt = input.action === 'pause' ? new Date() : null
  if (!host.inferenceResourceId) {
    await tx.localInferenceHost.update({ where: { id: input.hostId }, data: { pausedAt } })
    return true
  }
  const resourceId = host.inferenceResourceId
  await tx.$queryRaw`SELECT id FROM local_inference_resources WHERE id = ${resourceId}::uuid FOR UPDATE`
  await tx.localInferenceResource.update({
    where: { id: host.inferenceResourceId }, data: { pausedAt, controlRevision: { increment: 1 } },
  })
  await tx.localInferenceHost.updateMany({ where: { inferenceResourceId: resourceId }, data: { pausedAt } })
  return true
}

/** Lowering capacity drains existing reservations; it never revokes a running call. */
export const setLocalInferenceResourceCapacity = async (
  tx: Prisma.TransactionClient,
  input: { hostId: string; organizationId: string; custodianUserId: string; capacity: number; teamId?: string | null },
): Promise<boolean> => {
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 16) return false
  const teamScope = input.teamId
    ? [await localInferenceHostTeamScope(tx, input.organizationId, input.teamId)]
    : []
  const host = await tx.localInferenceHost.findFirst({
    where: {
      id: input.hostId, organizationId: input.organizationId, custodianUserId: input.custodianUserId, revokedAt: null,
      ...(teamScope.length ? { AND: teamScope } : {}),
    },
    select: { inferenceResourceId: true },
  })
  const resourceId = host?.inferenceResourceId
  if (!resourceId) return false
  await tx.$queryRaw`SELECT id FROM local_inference_resources WHERE id = ${resourceId}::uuid FOR UPDATE`
  await tx.localInferenceResource.update({
    where: { id: resourceId }, data: { capacity: input.capacity, controlRevision: { increment: 1 } },
  })
  return true
}
