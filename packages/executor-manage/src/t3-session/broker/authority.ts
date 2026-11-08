import type { Prisma } from '@prisma/client'
import type { ExecutorT3LaneOperation, ExecutorT3LaneReply, T3EffectSelection } from '@nessie/schemas/t3-session'
import { prepareT3OperationAdmission, consumeT3OperationAdmission, projectT3OperationResult,
  consumeT3NativeEffectAdmission } from '../authorization/operation-admission.js'

export type T3BrokerCredential = Parameters<typeof prepareT3OperationAdmission>[1]['credential']
export type T3BrokerAuthorityServices = Parameters<typeof prepareT3OperationAdmission>[0]

/** Concrete adapter to T08's live producer. Serialized references never restore
 * its opaque admission. Parent integrates this prerequisite before qualification.
 */
export function createT3BrokerAuthorization(services: T3BrokerAuthorityServices) {
  return {
    async prepare(request: ExecutorT3LaneOperation, reference: T3BrokerCredential | Prisma.JsonValue,
      signal = AbortSignal.timeout(5_000)) {
      const admission = await prepareT3OperationAdmission(services,
        { request, credential: reference as T3BrokerCredential }, signal)
      return {
        actor: admission.actor, reference: admission.reference, deadline: admission.deadline, purpose: admission.purpose,
        consume: (tx: Prisma.TransactionClient) => consumeT3OperationAdmission(tx, admission),
        project: async (reply: ExecutorT3LaneReply, tx: Prisma.TransactionClient): Promise<ExecutorT3LaneReply> => {
          await consumeT3OperationAdmission(tx, admission)
          if (reply.kind === 'transport-error') return reply
          return projectT3OperationResult(tx, admission, reply)
        },
        consumeEffect: (tx: Prisma.TransactionClient, selection: T3EffectSelection) =>
          consumeT3NativeEffectAdmission(tx, admission, selection),
      }
    },
  }
}
export type T3BrokerAuthorization = ReturnType<typeof createT3BrokerAuthorization>
