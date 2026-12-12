import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ExecutorT3LaneOperation, ExecutorT3LaneReply, T3EffectSelection } from '@nessie/schemas/t3-session'
import { prepareT3OperationAdmission, consumeT3OperationAdmission, projectT3OperationResult,
  consumeT3NativeEffectAdmission, prepareT3ActorOperationAdmission, prepareT3UiOperationAdmission,
  refreshT3ActorOperationAdmission,
  captureT3OperationReference, lockT3OperationAdmissions,
  prepareT3OperationInspection, prepareT3ActorOperationInspection, refreshT3OperationInspection,
  consumeT3OperationInspectionSource,
  type T3OperationAdmission, type T3OperationReference } from '../authorization/operation-admission.js'
import type { T3OperationSourceAccess } from '../authorization/operation-source.js'
import type { T3InitiationReference, T3OperationInitiation } from '../authorization/operation-initiation.js'
import type { T3CredentialReference } from '../authorization/credential-access.js'
import { object, requireT3 } from './validation.js'

export type T3BrokerCredential = Parameters<typeof prepareT3OperationAdmission>[1]['credential']
  | { readonly kind: 'actor'; readonly actor: AuthorizedActionContext; readonly mintPairedOrigin?: boolean }
  | { readonly kind: 'ui'; readonly actor: AuthorizedActionContext }
export type T3BrokerAuthorityServices = Parameters<typeof prepareT3OperationAdmission>[0]
export type T3BrokerAuthority = Pick<T3OperationAdmission,
  'actor' | 'deadline' | 'purpose' | 'initiation' | 'provenance'> & {
  admission: T3OperationAdmission;
  reference: { version: 1; credential: T3OperationReference; initiation: T3OperationAdmission['initiation'] };
  consume(tx: Prisma.TransactionClient): Promise<void>;
  consumeInspection(tx: Prisma.TransactionClient): Promise<T3OperationSourceAccess>;
  project(reply: ExecutorT3LaneReply, tx: Prisma.TransactionClient): Promise<ExecutorT3LaneReply>;
  consumeEffect(tx: Prisma.TransactionClient, selection: T3EffectSelection):
    ReturnType<typeof consumeT3NativeEffectAdmission>;
}
export interface T3BrokerAuthorization {
  prepare(request: ExecutorT3LaneOperation, credential: T3BrokerCredential,
    signal?: AbortSignal, initiation?: T3OperationInitiation | T3InitiationReference): Promise<T3BrokerAuthority>;
  inspect(request: ExecutorT3LaneOperation, credential: T3BrokerCredential,
    signal: AbortSignal, initiation?: T3OperationInitiation): Promise<T3BrokerAuthority>;
  restoreInspection(input: Parameters<typeof refreshT3OperationInspection>[1],
    signal: AbortSignal): Promise<T3BrokerAuthority>;
  restore(request: ExecutorT3LaneOperation, saved: Prisma.JsonValue, signal?: AbortSignal): Promise<T3BrokerAuthority>;
}

/** Concrete adapter to T08's live producer. Serialized references never restore
 * its opaque admission. Parent integrates this prerequisite before qualification.
 */
export function createT3BrokerAuthorization(services: T3BrokerAuthorityServices): T3BrokerAuthorization {
  const wrap = (admission: T3OperationAdmission): T3BrokerAuthority => {
    return {
      admission,
      actor: admission.actor, deadline: admission.deadline, purpose: admission.purpose,
      initiation: admission.initiation, provenance: admission.provenance,
      reference: { version: 1 as const, credential: captureT3OperationReference(admission),
        initiation: admission.initiation },
      consume: (tx: Prisma.TransactionClient) => consumeT3OperationAdmission(tx, admission),
      consumeInspection: (tx: Prisma.TransactionClient) => consumeT3OperationInspectionSource(tx, admission),
      project: async (reply: ExecutorT3LaneReply, tx: Prisma.TransactionClient): Promise<ExecutorT3LaneReply> => {
        await consumeT3OperationAdmission(tx, admission)
        if (reply.kind === 'transport-error') return reply
        return projectT3OperationResult(tx, admission, reply)
      },
      consumeEffect: (tx: Prisma.TransactionClient, selection: T3EffectSelection) =>
        consumeT3NativeEffectAdmission(tx, admission, selection),
    }
  }
  const prepare = async (request: ExecutorT3LaneOperation, credential: T3BrokerCredential,
    signal = AbortSignal.timeout(5_000), initiation?: T3OperationInitiation | T3InitiationReference) => {
    // Actor ingress is a separate real admission path. It must never manufacture
    // a browser principal or send the actor's captured origin to token admission.
    const admission = credential.kind === 'ui'
      ? await prepareT3UiOperationAdmission(services, { actor: credential.actor, request }, signal)
      : credential.kind === 'actor'
      ? await prepareT3ActorOperationAdmission(services, { actor: credential.actor, request }, signal)
      : await prepareT3OperationAdmission(
        services, { request, credential, ...(initiation ? { initiation } : {}) }, signal,
      )
    return wrap(admission)
  }
  return {
    prepare,
    async inspect(request: ExecutorT3LaneOperation, credential: T3BrokerCredential,
      signal: AbortSignal, initiation?: T3OperationInitiation) {
      requireT3(credential.kind !== 'ui', 'T3_OPERATION_UNBOUND')
      return wrap(credential.kind === 'actor'
        ? await prepareT3ActorOperationInspection(services, { request, actor: credential.actor,
          ...(credential.mintPairedOrigin ? { mintPairedOrigin: true } : {}) }, signal)
        : await prepareT3OperationInspection(services, { request, credential, initiation }, signal))
    },
    async restoreInspection(input: Parameters<typeof refreshT3OperationInspection>[1], signal: AbortSignal) {
      return wrap(await refreshT3OperationInspection(services, input, signal))
    },
    /** Only persisted broker records use restoration. Public contexts carry a
     * sealed initiation; a serialized origin is never a user authentication input.
     */
    async restore(request: ExecutorT3LaneOperation, saved: Prisma.JsonValue, signal = AbortSignal.timeout(5_000)) {
      const row = object(saved, ['version', 'credential', 'initiation'])
      requireT3(row.version === 1 && row.credential && typeof row.credential === 'object'
        && (row.initiation === null || row.initiation && typeof row.initiation === 'object'),
      'T3_LANE_AUTHORITY_EXPIRED')
      if ('kind' in row.credential && row.credential.kind === 'actor') {
        const reference = row.credential as Parameters<typeof refreshT3ActorOperationAdmission>[1]['reference']
        return wrap(await refreshT3ActorOperationAdmission(services, { reference, request }, signal))
      }
      return prepare(request, row.credential as T3CredentialReference, signal,
        row.initiation === null ? undefined : row.initiation as T3InitiationReference)
    },
  }
}

/** Sorted canonical policy/family locks, before any executor/source lock. The
 * underlying producer validates every opaque admission's process-local seal.
 */
export const lockT3BrokerAuthorities = (tx: Prisma.TransactionClient,
  authorities: readonly { admission: T3OperationAdmission }[]) =>
  lockT3OperationAdmissions(tx, authorities.map(authority => authority.admission))
