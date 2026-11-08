import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ExecutorT3CredentialFamily } from '@prisma/client'
import { captureHumanAuthorityReference, matchesCapturedHumanAuthority } from '@nessie/runtime'
import type { T3CredentialDb } from './credential-store.js'
import type { T3EnvironmentAdmission } from './admission.js'
import { T3EnvironmentError } from './errors.js'
import { verifyT3Dpop, t3CredentialHash } from './proof.js'
import { insertT3Credential, lockT3CredentialFamily, recordT3Proof } from './credential-store.js'
import { consumeT3CredentialAuthority, prepareT3CredentialHuman, requireT3CredentialUrl,
  type T3CredentialServices, type T3CredentialTarget } from './credential-authority.js'
import { requireT3LiveCredential } from './credential-exchange.js'
import { lockT3HumanAuthorityRows } from './authority-locks.js'
import { encodeT3AuthSession, encodeT3SocketTicket, t3AuthDescriptor, t3CredentialPermissions } from './original-auth.js'

const principalSeal = Symbol('nessie.t3.credential-principal')
const principals = new WeakSet<T3AuthenticatedCredential>()
export type T3CredentialReference = Readonly<{
  version: 1; familyId: string; credentialId: string; kind: 'access' | 'socket'
  humanAuthority: ReturnType<typeof captureHumanAuthorityReference>
}>
export type T3AuthenticatedCredential = Readonly<{
  actor: AuthorizedActionContext; admission: T3EnvironmentAdmission
  familyId: string; credentialId: string; access: 'read' | 'execute'
  kind: 'access' | 'socket'; proofKeyThumbprint: string | null
  expiresAt: string; [principalSeal]: true
}>
export type T3CredentialRequest = T3CredentialTarget & {
  token: string; scheme: 'Bearer' | 'DPoP'; proof?: string
  method: string; publicUrl: string; purpose?: 'read' | 'command'; socketUse?: 'rpc' | 'media'
}

/** Persist only inside a protected broker receipt/relay. This reference is never network authentication. */
export const captureT3CredentialReference = (value: T3AuthenticatedCredential): T3CredentialReference => {
  if (!principals.has(value)) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  return { version: 1, familyId: value.familyId, credentialId: value.credentialId, kind: value.kind,
    humanAuthority: captureHumanAuthorityReference(value.actor) }
}

const principal = (family: ExecutorT3CredentialFamily, credential: { id: string; expiresAt: Date },
  kind: 'access' | 'socket', actor: AuthorizedActionContext, admission: T3EnvironmentAdmission,
): T3AuthenticatedCredential => {
  const value: T3AuthenticatedCredential = Object.freeze({ actor, admission, familyId: family.id,
    credentialId: credential.id, access: family.access === 'execute' ? 'execute' : 'read', kind,
    proofKeyThumbprint: family.proofKeyThumbprint, expiresAt: credential.expiresAt.toISOString(),
    [principalSeal]: true as const })
  principals.add(value)
  return value
}

/** Access tokens are reusable with a fresh proof per HTTP request; socket tickets are consumed exactly once. */
export const authenticateT3EnvironmentCredential = async (
  services: T3CredentialServices, input: T3CredentialRequest,
): Promise<T3AuthenticatedCredential> => {
  if (!input.token || input.token.length > 256) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  const kind = input.socketUse ? 'socket' : 'access'
  const saved = await services.prisma.executorT3Credential.findUnique({
    where: { tokenHash: t3CredentialHash(input.token) }, include: { family: true },
  })
  requireT3LiveCredential(saved, kind, new Date())
  const family = saved!.family
  requireT3CredentialUrl(family, input.publicUrl)
  if (input.socketUse && (saved!.socketUse !== input.socketUse
    || input.method !== 'GET' || (input.socketUse === 'rpc'
      && new URL(input.publicUrl).pathname !== new URL('ws', family.publicBaseUrl).pathname))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  if (input.scheme !== (family.proofKeyThumbprint ? 'DPoP' : 'Bearer')) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  }
  const proof = input.proof ? await verifyT3Dpop({ proof: input.proof, method: input.method,
    publicUrl: input.publicUrl, accessToken: input.token, expectedThumbprint: family.proofKeyThumbprint }) : undefined
  if (family.proofKeyThumbprint && !proof) throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  const actor = await prepareT3CredentialHuman(services, family, input.purpose === 'command' || kind === 'socket')
  return services.prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [actor])
    const now = new Date()
    const current = await lockT3CredentialFamily(tx, family.id, now)
    const credential = requireT3LiveCredential(await tx.executorT3Credential.findUnique({
      where: { id: saved!.id },
    }), kind, now)
    const parent = kind === 'socket' ? requireT3LiveCredential(await tx.executorT3Credential.findUnique({
      where: { id: credential.parentId! },
    }), 'access', now) : null
    const admission = await consumeT3CredentialAuthority(tx, actor, current, input, input.purpose ?? 'read', now)
    await recordT3Proof(tx, family.id, proof, now)
    if (kind === 'socket') {
      const spent = await tx.executorT3Credential.updateMany({ where: { id: credential.id,
        consumedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now } })
      if (spent.count !== 1) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_CONSUMED')
    }
    return principal(current, { id: credential.id, expiresAt: parent?.expiresAt ?? credential.expiresAt },
      kind, actor, admission)
  })
}

/** Called before each broker page/delivery and by its bounded idle-stream renewal. No proof replay is performed. */
export const revalidateT3EnvironmentCredential = async (
  services: T3CredentialServices, previous: T3AuthenticatedCredential, target: T3CredentialTarget,
  purpose: 'read' | 'command' = 'read',
): Promise<T3AuthenticatedCredential> => {
  return refreshT3CredentialReference(services, captureT3CredentialReference(previous), target, purpose)
}

/** Trusted broker state only: reread the original authority; serializing a reference does not carry admission. */
export const refreshT3CredentialReference = async (
  services: T3CredentialServices, reference: T3CredentialReference, target: T3CredentialTarget,
  purpose: 'read' | 'command' = 'read',
): Promise<T3AuthenticatedCredential> => {
  if (reference.version !== 1 || (reference.kind !== 'access' && reference.kind !== 'socket')) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  }
  const family = await services.prisma.executorT3CredentialFamily.findUnique({ where: { id: reference.familyId } })
  if (!family) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const actor = await prepareT3CredentialHuman(services, family, purpose === 'command')
  return services.prisma.$transaction(tx => consumeT3CredentialReference(tx, reference, actor, target, purpose))
}

/** Final under-lock check for broker delivery. The actor must carry a freshly prepared canonical receipt. */
export const consumeT3CredentialReference = async (
  tx: T3CredentialDb, reference: T3CredentialReference, actor: AuthorizedActionContext,
  target: T3CredentialTarget, purpose: 'read' | 'command',
): Promise<T3AuthenticatedCredential> => {
  if (reference.version !== 1 || !matchesCapturedHumanAuthority(reference.humanAuthority, actor)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  }
  const now = new Date()
  await lockT3HumanAuthorityRows(tx, [actor])
  const current = await lockT3CredentialFamily(tx, reference.familyId, now)
  if (!matchesCapturedHumanAuthority(current.humanAuthority, actor)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  }
  // A consumed socket admission lives until its parent access token expires, not the unused-ticket deadline.
  const saved = await tx.executorT3Credential.findUnique({ where: { id: reference.credentialId } })
  if (!saved || saved.revokedAt || saved.familyId !== current.id || saved.kind !== reference.kind
    || (reference.kind === 'socket' && !saved.consumedAt)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  }
  const live = reference.kind === 'socket' ? requireT3LiveCredential(await tx.executorT3Credential.findUnique({
    where: { id: saved.parentId! },
  }), 'access', now) : requireT3LiveCredential(saved, 'access', now)
  const admission = await consumeT3CredentialAuthority(tx, actor, current, target, purpose, now)
  return principal(current, { id: saved.id, expiresAt: live.expiresAt }, reference.kind, actor, admission)
}

export const issueT3EnvironmentSocketTicket = async (
  services: T3CredentialServices, input: T3CredentialRequest, use: 'rpc' | 'media',
) => {
  const target = new URL(input.publicUrl)
  const path = `/t3/environments/${encodeURIComponent(input.routeKey)}/api/auth/websocket-ticket`
  if (input.method !== 'POST' || (target.pathname !== `${path}/${use}` && !(use === 'rpc' && target.pathname === path))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  // Minting is an upgrade: the original human authority is freshly checked.
  const authenticated = await authenticateT3EnvironmentCredential(services, { ...input, purpose: 'read' })
  const family = await services.prisma.executorT3CredentialFamily.findUnique({ where: { id: authenticated.familyId } })
  if (!family) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const actor = await prepareT3CredentialHuman(services, family, true)
  return services.prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [actor])
    const now = new Date()
    const current = await lockT3CredentialFamily(tx, family.id, now)
    await consumeT3CredentialAuthority(tx, actor, current, input, 'read', now)
    const access = requireT3LiveCredential(await tx.executorT3Credential.findUnique({
      where: { id: authenticated.credentialId },
    }), 'access', now)
    const issued = await insertT3Credential(tx, current, 'socket', now, access.id, use)
    return encodeT3SocketTicket({ ticket: issued.token, expiresAt: issued.credential.expiresAt.toISOString() })
  })
}

export const readT3EnvironmentAuthSession = async (services: T3CredentialServices, input: T3CredentialRequest) => {
  const admitted = await authenticateT3EnvironmentCredential(services, input)
  const permissions = t3CredentialPermissions(admitted.access)
  return encodeT3AuthSession({ authenticated: true, auth: t3AuthDescriptor, scopes: permissions, permissions,
    sessionMethod: admitted.proofKeyThumbprint ? 'dpop-access-token' : 'bearer-access-token',
    expiresAt: admitted.expiresAt })
}
