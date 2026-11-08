import type { Prisma } from '@prisma/client'
import type { ExecutorT3LaneOperation, ExecutorT3LaneReply, T3EffectSelection } from '@nessie/schemas/t3-session'
import { prepareT3OperationAdmission, consumeT3OperationAdmission, projectT3OperationResult,
  consumeT3NativeEffectAdmission } from '../authorization/operation-admission.js'
import type { T3InitiationReference, T3OperationInitiation } from '../authorization/operation-initiation.js'
import type { T3CredentialReference } from '../authorization/credential-access.js'
import { object, requireT3 } from './validation.js'

export type T3BrokerCredential = Parameters<typeof prepareT3OperationAdmission>[1]['credential']
export type T3BrokerAuthorityServices = Parameters<typeof prepareT3OperationAdmission>[0]

/** Concrete adapter to T08's live producer. Serialized references never restore
 * its opaque admission. Parent integrates this prerequisite before qualification.
 */
export function createT3BrokerAuthorization(services: T3BrokerAuthorityServices) {
  const prepare = async (request: ExecutorT3LaneOperation, credential: T3BrokerCredential,
    signal = AbortSignal.timeout(5_000), initiation?: T3OperationInitiation | T3InitiationReference) => {
    const admission = await prepareT3OperationAdmission(services,
      { request, credential, ...(initiation ? { initiation } : {}) }, signal)
    return {
      actor: admission.actor, deadline: admission.deadline, purpose: admission.purpose,
      initiation: admission.initiation, provenance: admission.provenance,
      reference: { version: 1 as const, credential: admission.reference, initiation: admission.initiation },
      consume: (tx: Prisma.TransactionClient) => consumeT3OperationAdmission(tx, admission),
      project: async (reply: ExecutorT3LaneReply, tx: Prisma.TransactionClient): Promise<ExecutorT3LaneReply> => {
        await consumeT3OperationAdmission(tx, admission)
        if (reply.kind === 'transport-error') return reply
        return projectT3OperationResult(tx, admission, reply)
      },
      consumeEffect: (tx: Prisma.TransactionClient, selection: T3EffectSelection) =>
        consumeT3NativeEffectAdmission(tx, admission, selection),
    }
  }
  return {
    prepare,
    /** Only persisted broker records use restoration. Public contexts carry a
     * sealed initiation; a serialized origin is never a user authentication input.
     */
    restore(request: ExecutorT3LaneOperation, saved: Prisma.JsonValue, signal = AbortSignal.timeout(5_000)) {
      const row = object(saved, ['version', 'credential', 'initiation'])
      requireT3(row.version === 1 && row.credential && typeof row.credential === 'object'
        && (row.initiation === null || row.initiation && typeof row.initiation === 'object'),
      'T3_LANE_AUTHORITY_EXPIRED')
      return prepare(request, row.credential as T3CredentialReference, signal,
        row.initiation === null ? undefined : row.initiation as T3InitiationReference)
    },
  }
}
export type T3BrokerAuthorization = ReturnType<typeof createT3BrokerAuthorization>
