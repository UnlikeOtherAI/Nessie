import { authorizeExecutorDaemonControlCall, authorizeExecutorDaemonControlCallInTransaction }
  from '../../executor-daemon.js'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import { consumeT3NativeExecutionAdmission, consumeT3NativeExecutionReceipt }
  from '../authorization/native-execution-admission.js'
import { consumeT3NativeExecutionFrameAdmission } from '../authorization/native-execution-frames.js'
import { consumeT3NativeExecutionSecretReadAdmission } from '../authorization/native-execution-secret-reads.js'
import { consumeT3NativeExecutionPreclaimAdmission } from '../authorization/native-execution-preclaims.js'
import { consumeT3ExecutionIssuerOffer, consumeT3ExecutionIssuerProof, pendingT3ExecutionIssuerChallenges }
  from '../authorization/native-execution-issuer.js'
import { lockT3BrokerAuthorities } from './authority.js'
import { relayOperation, t3RelayKey, type T3BrokerDeps } from './exchange.js'
import { T3NativeExecutionIntakeSchema } from './native-execution-codec.js'
import { signT3NativeExecutionAdmission, type T3NativeExecutionSigner } from './native-execution-signing.js'
import { signT3NativeExecutionFrameAdmission } from './native-frame-signing.js'
import { signT3NativeExecutionSecretReadAdmission } from './native-secret-read-signing.js'
import { signT3NativeExecutionPreclaimAdmission } from './native-preclaim-signing.js'
import { consumeT3NativeLegacyShellAdmission } from '../authorization/native-execution-legacy-shells.js'
import { signT3NativeLegacyShellAdmission } from './native-legacy-shell-signing.js'
import { consumeT3NativeShutdownAdmission } from '../authorization/native-execution-shutdown.js'
import { signT3NativeShutdownAdmission } from './native-shutdown-signing.js'
import { requireT3 } from './validation.js'

export type T3NativeExecutionDeps = T3BrokerDeps & { publicOrigin: string }

/** Execution-purpose enrollment and phases share the actual daemon verifier.
 * A machine signature transports a candidate/receipt; it never approves a key,
 * manufactures original-human authority or attests provider output.
 */
export async function exchangeT3NativeExecution(deps: T3NativeExecutionDeps,
  issuer: T3NativeExecutionSigner, raw: unknown) {
  const input = T3NativeExecutionIntakeSchema.parse(raw)
  const { signature, ...payload } = input
  const control = { ...input, payload, signature, type: 't3_native_execution' as const }
  if (input.operation === 'execution.issuer.offer' || input.operation === 'execution.issuer.proof'
    || input.operation === 'execution.issuer.pending') {
    return authorizeExecutorDaemonControlCall(deps.prisma, control, async tx => {
      if (input.operation === 'execution.issuer.pending') {
        return pendingT3ExecutionIssuerChallenges(tx, input.executorId)
      }
      if (input.operation === 'execution.issuer.offer') {
        requireT3(input.descriptor.executorId === input.executorId
          && input.descriptor.pairedOrigin === deps.publicOrigin, 'T3_EXECUTION_ISSUER_MISMATCH')
        return consumeT3ExecutionIssuerOffer(tx, input.executorId, input.descriptor)
      }
      return consumeT3ExecutionIssuerProof(tx, input.executorId, input.receipt)
    })
  }

  // Authenticate before exposing any saved reference or invoking human refresh.
  await authorizeExecutorDaemonControlCall(deps.prisma, control, async () => undefined)
  const original = await deps.prisma.executorT3Relay.findUnique({ where: t3RelayKey(input) })
  requireT3(original && original.requestCiphertext && original.commandId && original.expiresAt > new Date()
    && ['offered', 'responding'].includes(original.state)
    && original.requestDigest === input.relayHmac && original.connectionEpoch.toString() === input.connectionEpoch,
  'T3_EXECUTION_RELAY_UNAVAILABLE')
  const request = relayOperation(deps, original)
  requireT3(request.kind === 'request' && request.commandId === original.commandId, 'T3_EXECUTION_RELAY_MISMATCH')
  const authority = await deps.authorization.restore(request, original.authorityReference, AbortSignal.timeout(5_000))
  return deps.prisma.$transaction(async tx => {
    await lockT3BrokerAuthorities(tx, [authority])
    return authorizeExecutorDaemonControlCallInTransaction(tx, control, async tx => {
      const row = await tx.executorT3Relay.findUnique({ where: t3RelayKey(input) })
      requireT3(row && row.requestCiphertext && row.expiresAt > new Date()
        && ['offered', 'responding'].includes(row.state)
        && row.requestDigest === original.requestDigest && row.requestDigest === input.relayHmac
        && row.connectionEpoch.toString() === input.connectionEpoch
        && row.runtimeGeneration === request.runtimeGeneration && row.commandId === request.commandId
        && row.fingerprintKeyVersion === original.fingerprintKeyVersion
        && canonicalExecutorJson(row.authorityReference) === canonicalExecutorJson(original.authorityReference),
      'T3_EXECUTION_RELAY_UNAVAILABLE')
      relayOperation(deps, row)
      await authority.consume(tx)
      requireT3(authority.purpose === 'command' && authority.initiation && authority.provenance,
        'T3_EXECUTION_INITIATION_REQUIRED')
      if (input.operation === 'execution.secretRead') {
        const admission = await consumeT3NativeExecutionSecretReadAdmission(tx, authority.admission, input.input)
        await authority.consume(tx)
        return signT3NativeExecutionSecretReadAdmission(issuer, admission)
      }
      if (input.operation === 'execution.preclaim') {
        const admission = await consumeT3NativeExecutionPreclaimAdmission(tx, authority.admission, input.input)
        await authority.consume(tx)
        return signT3NativeExecutionPreclaimAdmission(issuer, admission)
      }
      if (input.operation === 'execution.prepareShutdown') {
        const admission = await consumeT3NativeShutdownAdmission(tx, authority.admission, input.input)
        await authority.consume(tx)
        return signT3NativeShutdownAdmission(issuer, admission)
      }
      if (input.operation === 'execution.legacyShells') {
        const admission = await consumeT3NativeLegacyShellAdmission(tx, authority.admission, input.input)
        await authority.consume(tx)
        return signT3NativeLegacyShellAdmission(issuer, admission)
      }
      if (input.operation === 'execution.frame') {
        // Selector is only reservation + protected FRAME_PREPARATION receipt.
        // The owning consumer reconstructs binding and actual serializer bytes;
        // a daemon-authenticated method/hash DTO is never frame authority.
        const admission = await consumeT3NativeExecutionFrameAdmission(tx, authority.admission, input.input)
        await authority.consume(tx)
        return signT3NativeExecutionFrameAdmission(issuer, admission)
      }
      if (input.operation === 'execution.phase') {
        const admission = await consumeT3NativeExecutionAdmission(tx, authority.admission, input.input)
        await authority.consume(tx)
        return signT3NativeExecutionAdmission(issuer, admission)
      }
      const result = await consumeT3NativeExecutionReceipt(tx, authority.admission, input.receipt)
      await authority.consume(tx)
      return result
    })
  })
}
