import type { PrismaClient } from '@prisma/client'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { object, requireT3, signed, signedFields, text } from '../broker/validation.js'
import { lockT3Source } from './currentness.js'

/** Loss of an already admitted source may revoke readiness. There is no inverse
 * daemon-only operation: restoring readiness needs physical/human publication
 * admission, complete metadata, ordered pages and the current capture watermark.
 */
export async function recordT3SourceUnavailable(prisma: PrismaClient, input: unknown, now = new Date()) {
  const row = object(input, [...signedFields, 'operation', 'environmentId', 'physicalRootKey', 'captureGeneration'])
  requireT3(row.operation === 't3.catalog.unavailable', 'T3_INVALID_OPERATION')
  const { signature, ...credentials } = signed(row)
  const payload = { ...credentials, operation: 't3.catalog.unavailable' as const,
    environmentId: text(row.environmentId), physicalRootKey: text(row.physicalRootKey),
    captureGeneration: text(row.captureGeneration) }
  return authorizeExecutorDaemonControlCall(prisma, { ...credentials, signature, payload,
    type: 't3_catalog' }, async tx => {
    const root = await lockT3Source(tx, payload)
    requireT3(root.captureGeneration === payload.captureGeneration, 'T3_CAPTURE_GENERATION_CONFLICT')
    await tx.executorT3SourceRoot.update({ where: { executorId_physicalRootKey: {
      executorId: payload.executorId, physicalRootKey: payload.physicalRootKey,
    } }, data: { availability: 'unavailable' } })
    return { operation: payload.operation, generation: payload.captureGeneration, state: 'unavailable' as const }
  }, now)
}
