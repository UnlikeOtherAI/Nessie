import type { ExecutorT3Credential } from '@prisma/client'
import { T3EnvironmentError } from './errors.js'
import { t3CredentialHash, verifyT3Dpop } from './proof.js'
import { insertT3Credential, lockT3CredentialFamily, recordT3Proof } from './credential-store.js'
import { consumeT3CredentialAuthority, prepareT3CredentialHuman,
  type T3CredentialServices, type T3CredentialTarget } from './credential-authority.js'
import { decodeT3TokenExchange, encodeT3AccessToken, t3CredentialPermissions } from './original-auth.js'
import { lockT3HumanAuthorityRows } from './authority-locks.js'

export const requireT3LiveCredential = (
  credential: ExecutorT3Credential | null, kind: 'bootstrap' | 'access' | 'socket', now: Date,
  allowConsumed = false,
): ExecutorT3Credential => {
  now = new Date(Math.max(now.getTime(), Date.now()))
  if (!credential || credential.kind !== kind) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  if (credential.revokedAt || credential.expiresAt <= now) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  }
  if (!allowConsumed && credential.consumedAt) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_CONSUMED')
  return credential
}

export const exchangeT3EnvironmentBootstrap = async (
  services: T3CredentialServices, target: T3CredentialTarget, rawBody: unknown, dpop?: string,
) => {
  let body: ReturnType<typeof decodeT3TokenExchange>
  try { body = decodeT3TokenExchange(rawBody) } catch {
    throw new T3EnvironmentError('T3_ENVIRONMENT_REQUEST_INVALID')
  }
  if (body.subject_token.length > 256) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  const saved = await services.prisma.executorT3Credential.findUnique({
    where: { tokenHash: t3CredentialHash(body.subject_token) }, include: { family: true },
  })
  requireT3LiveCredential(saved, 'bootstrap', new Date())
  const family = saved!.family
  const actor = await prepareT3CredentialHuman(services, family, true)
  const permissions = t3CredentialPermissions(family.access)
  // Scope requests may repeat the exact grant. They cannot silently narrow a family then re-expand it on renewal.
  if (body.scope && body.scope !== permissions.join(' ')) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  const proof = dpop ? await verifyT3Dpop({ proof: dpop, method: 'POST',
    publicUrl: `${family.publicBaseUrl}oauth/token`, expectedThumbprint: family.proofKeyThumbprint }) : undefined
  if (family.proofKeyThumbprint && !proof) throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  return services.prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [actor])
    const now = new Date()
    let current = await lockT3CredentialFamily(tx, family.id, now)
    await consumeT3CredentialAuthority(tx, actor, current, target, current.access === 'execute' ? 'command' : 'read', now)
    const credential = requireT3LiveCredential(await tx.executorT3Credential.findUnique({
      where: { id: saved!.id },
    }), 'bootstrap', now)
    if (current.proofKeyThumbprint && current.proofKeyThumbprint !== proof?.thumbprint) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
    }
    await recordT3Proof(tx, family.id, proof, now)
    if (proof && !current.proofKeyThumbprint) {
      if (await tx.executorT3Credential.count({ where: { familyId: family.id, kind: 'access' } })) {
        throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
      }
      current = await tx.executorT3CredentialFamily.update({ where: { id: family.id },
        data: { proofKeyThumbprint: proof.thumbprint } })
    }
    const spent = await tx.executorT3Credential.updateMany({ where: { id: credential.id,
      consumedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now } })
    if (spent.count !== 1) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_CONSUMED')
    const issued = await insertT3Credential(tx, current, 'access', now, credential.id)
    return encodeT3AccessToken({ access_token: issued.token,
      issued_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      token_type: current.proofKeyThumbprint ? 'DPoP' : 'Bearer',
      expires_in: Math.floor((issued.credential.expiresAt.getTime() - now.getTime()) / 1000),
      scope: permissions.join(' '),
    })
  })
}
