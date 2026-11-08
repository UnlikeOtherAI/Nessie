import { createHash, sign } from 'node:crypto'
import { T3EffectAuthorityCheckSchema, T3EffectGrantReferenceSchema, T3_EFFECT_SIGNATURE_DOMAIN,
  type T3EffectAuthorityChecked } from '@nessie/schemas/t3-session'
import { canonicalExecutorJson, canonicalExecutorPayload } from '../../executor-canonical-json.js'
import { authorizeExecutorDaemonControlCall, authorizeExecutorDaemonControlCallInTransaction }
  from '../../executor-daemon.js'
import { relayOperation, t3RelayKey, type T3BrokerDeps } from './exchange.js'
import { requireT3 } from './validation.js'
import { resolveT3BrokerRouting } from './routing.js'
import { lockT3BrokerAuthorities } from './authority.js'

/** Dedicated T3 grant, never the native managed-start session_authority route.
 * Signing settings belong to the existing Nessie application JWKS identity.
 */
export async function checkT3EffectAuthority(deps: T3BrokerDeps,
  issuer: { kid: string; privateKeyPem: string }, value: unknown): Promise<T3EffectAuthorityChecked> {
  const input = T3EffectAuthorityCheckSchema.parse(value)
  const { signature, ...payload } = input
  requireT3(input.executorId === input.selection.executorId
    && input.connectionEpoch === input.selection.connectionEpoch, 'T3_EFFECT_BINDING_MISMATCH')
  const control = { ...input, signature, payload, type: 't3_effect_authority' as const }
  await authorizeExecutorDaemonControlCall(deps.prisma, control, async () => undefined)
  const original = await deps.prisma.executorT3Relay.findUnique({ where: t3RelayKey(input.selection) })
  requireT3(original && original.requestCiphertext && original.expiresAt > new Date(), 'T3_EFFECT_INTENT_EXPIRED')
  const request = relayOperation(deps, original)
  requireT3(request.kind === 'request' && request.commandId === input.selection.commandId
    && original.requestDigest === input.selection.requestDigest
    && request.runtimeGeneration === input.selection.runtimeGeneration, 'T3_EFFECT_BINDING_MISMATCH')
  const authority = await deps.authorization.restore(request, original.authorityReference)
  return deps.prisma.$transaction(async tx => {
    await lockT3BrokerAuthorities(tx, [authority])
    return authorizeExecutorDaemonControlCallInTransaction(tx, control, async tx => {
    const row = await tx.executorT3Relay.findUnique({ where: t3RelayKey(input.selection) })
    requireT3(row && row.requestCiphertext && row.expiresAt > new Date()
      && ['offered', 'responding'].includes(row.state) && row.requestDigest === original.requestDigest
      && row.connectionEpoch === BigInt(input.connectionEpoch)
      && row.runtimeGeneration === input.selection.runtimeGeneration, 'T3_EFFECT_INTENT_EXPIRED')
    await authority.consume(tx)
    const routing = await resolveT3BrokerRouting(tx, input.selection)
    requireT3(routing.runtimeGeneration === input.selection.runtimeGeneration, 'T3_EFFECT_BINDING_MISMATCH')
    // Needs real provider-session/native association authority. Alias identity,
    // import permission and pairing cannot replace this consumption.
    await authority.consumeEffect(tx, input.selection)
    const issuedAt = new Date()
    const expiresAt = new Date(Math.min(issuedAt.getTime() + 5_000, Date.parse(input.observedAt) + 5_000,
      Date.parse(authority.deadline), row.expiresAt.getTime()))
    requireT3(expiresAt > issuedAt, 'T3_EFFECT_INTENT_EXPIRED')
    const grant = T3EffectGrantReferenceSchema.parse({ ...input.selection, issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(), requestNonce: input.requestNonce,
      requestProofDigest: `sha256:${createHash('sha256').update(canonicalExecutorJson(payload)).digest('hex')}` })
    await authority.consume(tx)
    return { grant, keyId: issuer.kid, signature: sign('RSA-SHA256',
      Buffer.from(canonicalExecutorPayload(T3_EFFECT_SIGNATURE_DOMAIN, grant)), issuer.privateKeyPem).toString('base64url') }
    })
  })
}
