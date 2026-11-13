import { AuthorizedActionContextSchema, captureActorAuthorityReference,
  type AuthorizedActionContext } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { ExecutorT3Request } from '@nessie/schemas/t3-session'
import { fingerprintT3Command, requireSameT3Command } from '@nessie/schemas/t3-session/server'
import { t3FingerprintKey, t3RelayDigest } from './crypto.js'
import { requireT3 } from './validation.js'

function principal(actor: AuthorizedActionContext) {
  const identity = actor.actionContext.uoaIdentity
  return JSON.stringify({ actor: actor.actor, tenant: actor.tenant,
    effectiveUserId: actor.actionContext.effectiveUserId, agentCredentialId: actor.actionContext.agentCredentialId,
    authorizerOrigin: actor.actionContext.authorizerOrigin, purpose: actor.actionContext.purpose,
    uoa: identity ? { subject: identity.subject,
      organizationId: identity.organizationId, teamId: identity.teamId } : null })
}

/** One fingerprint implementation for first intake and read-only reconciliation.
 * Current authority consumption is separate; captured receipt actors are never ingress.
 */
export function t3InitiatedCommandIdentity(encryptionKeyRing: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, request: ExecutorT3Request, initiation: unknown,
  old?: { actorReference: unknown; fingerprint: string; fingerprintKeyVersion: string } | null) {
  const reference = captureActorAuthorityReference(actor)
  const captured = old ? AuthorizedActionContextSchema.parse(old.actorReference) : reference
  requireT3(principal(captured) === principal(reference), 'T3_COMMAND_ID_CONFLICT')
  const key = t3FingerprintKey(encryptionKeyRing, old?.fingerprintKeyVersion)
  const fingerprint = t3RelayDigest(encryptionKeyRing, {
    domain: 'nessie.t3.initiated-command.v1', initiation,
    command: fingerprintT3Command({ key: key.key, actor: captured, request }),
  }, key.version).digest
  if (old) requireSameT3Command(old.fingerprint, fingerprint)
  return { captured, fingerprint, fingerprintKeyVersion: key.version }
}
