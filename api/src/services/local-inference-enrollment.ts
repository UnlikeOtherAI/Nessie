import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import {
  prepareExecutorOwnerPrincipal, consumeExecutorOwnerPrincipal,
  type ExecutorOwnerPrincipalInput, type PreparedExecutorOwnerPrincipal,
} from '@nessie/team-admin'
import type { LocalInferenceDaemonAuthorization } from './local-inference-daemon-auth.js'

declare const enrollmentBrand: unique symbol
export type PreparedLocalInferenceEnrollment = { readonly [enrollmentBrand]: true }
// eslint-disable-next-line no-restricted-syntax -- Ephemeral receipts; consume rechecks durable custody and fences.
const receipts = new WeakMap<PreparedLocalInferenceEnrollment, {
  input: ExecutorOwnerPrincipalInput; principal: PreparedExecutorOwnerPrincipal
  hostId: string; organizationId: string; custodianUserId: string; hostEpoch: number
}>()

/** Pairing is independent for each organisation; the physical key cannot confer it. */
export const prepareLocalInferenceEnrollment = async (prisma: PrismaClient,
  authorization: LocalInferenceDaemonAuthorization, config: NessieConfig,
  humanAuthority?: HumanAuthorityAdmission): Promise<PreparedLocalInferenceEnrollment> => {
  const host = authorization.host
  if (host.role !== 'local_weights' || host.transport !== 'executor' || !host.executorId
    || !authorization.executorConnectionEpoch) throw new Error('LOCAL_ENROLLMENT_AUTHORITY_REQUIRED')
  const input = { executorId: host.executorId, connectionEpoch: authorization.executorConnectionEpoch,
    config, serverOrigin: config.api.publicUrl ? new URL(config.api.publicUrl).origin : 'http://localhost' }
  const principal = await prepareExecutorOwnerPrincipal(prisma, input, { humanAuthority })
  const prepared = Object.freeze(Object.create(null)) as PreparedLocalInferenceEnrollment
  receipts.set(prepared, { input, principal, hostId: host.id, organizationId: host.organizationId,
    custodianUserId: host.custodianUserId, hostEpoch: host.connectionEpoch })
  return prepared
}

/** Consume the live authority receipt under the existing connection and host fences. */
export const consumeLocalInferenceEnrollment = async (tx: Prisma.TransactionClient,
  prepared: PreparedLocalInferenceEnrollment, host: {
    id: string; organizationId: string; custodianUserId: string; connectionEpoch: number
  }): Promise<boolean> => {
  const retained = receipts.get(prepared)
  if (!retained || retained.hostId !== host.id || retained.organizationId !== host.organizationId
    || retained.custodianUserId !== host.custodianUserId || retained.hostEpoch !== host.connectionEpoch) return false
  const principal = await consumeExecutorOwnerPrincipal(tx, retained.input, retained.principal)
  await tx.$queryRaw`SELECT id FROM local_inference_hosts WHERE id = ${host.id}::uuid FOR SHARE`
  const current = await tx.localInferenceHost.findFirst({ where: { id: host.id,
    organizationId: host.organizationId, custodianUserId: host.custodianUserId,
    executorId: retained.input.executorId, connectionEpoch: host.connectionEpoch, revokedAt: null,
    role: 'local_weights', transport: 'executor' }, select: { id: true } })
  if (!current) return false
  return principal.organizationId === host.organizationId && principal.ownerUserId === host.custodianUserId
}
