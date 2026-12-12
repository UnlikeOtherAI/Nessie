import { createHash, randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient, UoaAssuranceCredential } from '@prisma/client'
import { parseAgentAccessCredentialTeams } from '@nessie/db'
import {
  agentGrantResource, decryptWithKeyRing, encryptWithKeyRing, isUoaAuthorizationUnavailableRejection,
  issueUoaAgentGrant, loadUoaDelegatedIdentitySettings,
  renewUoaAgentGrant, revokeUoaAgentGrant, toEncryptionKeyRing,
  UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError,
  type EncryptionKeyRingInput, type UoaAgentGrantRenewal, type UoaAssuranceResolver,
  type UoaDelegatedIdentitySettings, type UoaOrgRequestDeps,
} from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

/**
 * Nessie's half of a lasting MCP connection (docs/plans/2026-11-22-lasting-mcp-connections.md).
 *
 * A connection that refreshes holds a UOA agent connection grant per team instead of the
 * approver's sign-in proof. The grant's handle is kept, encrypted, as a custody row of kind
 * `agent_grant`; the credential's `uoaIdentity` names that row, so everything the program starts
 * keeps signing as its person through the one custody resolver. UOA decides on every use and
 * keeps the 90-day idle clock; only the program's own calls move it.
 */

export type AgentGrantDeps = {
  encryptionKeyRing: EncryptionKeyRingInput
  assuranceResolver: UoaAssuranceResolver
  /** `NESSIE_API_PUBLIC_URL`; no grant is issued without it. */
  apiPublicUrl: string | null | undefined
  settings?: UoaDelegatedIdentitySettings | null
  /** The UOA request transport; tests inject a fake one. */
  request?: Omit<UoaOrgRequestDeps, 'subjectAssertion'>
}

/** The grant settings an API instance owns: its key ring, custody resolver and public URL. */
export const agentGrantDeps = (context: { encryptionKeyRing: EncryptionKeyRingInput;
  uoaAssuranceResolver: UoaAssuranceResolver; config: { api?: { publicUrl?: string | null } } }): AgentGrantDeps => ({
  encryptionKeyRing: context.encryptionKeyRing,
  assuranceResolver: context.uoaAssuranceResolver,
  apiPublicUrl: context.config.api?.publicUrl ?? null,
})

type GrantRenewal =
  | { status: 'allowed'; renewal: UoaAgentGrantRenewal }
  | { status: 'denied' | 'unavailable' }

export const agentGrantSettings = (deps: AgentGrantDeps): UoaDelegatedIdentitySettings | null => {
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  return settings ? { ...settings, assuranceResolver: deps.assuranceResolver } : null
}

/** One stable UOA request id per approval and team, so a retried redemption recovers the same grant. */
export const agentGrantRequestId = (approvalId: string, teamId: string): string => {
  const hex = createHash('sha256').update(`nessie-agent-grant:${approvalId}:${teamId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Issue a grant from the approver's live proof and keep its handle in custody. Returns the
 * identity the credential should carry, or null when this deployment issues no grants (no UOA
 * settings or public URL) or UOA refused one, in which case the credential stays bound to the
 * approver's sign-in as before.
 */
export const issueAgentConnectionGrant = async (
  tx: Pick<Prisma.TransactionClient, 'uoaAssuranceCredential'>,
  deps: AgentGrantDeps,
  input: { identity: UoaSessionIdentity; approvalId: string; connectionId: string;
    allTeams?: boolean; teamAvatarUpload?: boolean },
): Promise<{ identity: UoaSessionIdentity; expiresAt: Date } | null> => {
  const settings = agentGrantSettings(deps)
  const identity = input.identity
  if (input.teamAvatarUpload && input.allTeams) return null
  if (!settings || !deps.apiPublicUrl || identity.tokenVersion === null || !identity.assuranceCredentialId) return null
  const requestId = agentGrantRequestId(input.approvalId, identity.teamId)
  let issued
  try {
    issued = await issueUoaAgentGrant(settings, { organizationId: identity.organizationId, subject: identity.subject,
      teamId: identity.teamId, tokenVersion: identity.tokenVersion,
      assuranceCredentialId: identity.assuranceCredentialId },
    { requestId, allTeams: input.allTeams, connectionId: input.connectionId, teamAvatarUpload: input.teamAvatarUpload,
      resource: agentGrantResource(deps.apiPublicUrl) }, deps.request)
  } catch (error) {
    if (!(error instanceof UoaOrgRequestRejectedError)) throw error
    if (input.teamAvatarUpload) {
      if (isUoaAuthorizationUnavailableRejection(error) || error.statusCode >= 500) {
        throw new UoaOrgRequestUnavailableError('[uoa] team avatar grant issuance is temporarily unavailable')
      }
      return null
    }
    console.warn('[mcp-agent] UOA refused an agent connection grant; the connection keeps its sign-in deadline',
      { status: error.statusCode, code: error.upstreamCode })
    return null
  }
  const sealed = encryptWithKeyRing(toEncryptionKeyRing(deps.encryptionKeyRing), 'uoa.assurance', issued.handle)
  const custodyId = randomUUID()
  await tx.uoaAssuranceCredential.create({ data: {
    // The handle exists only sealed in `ciphertext`; the public id names the UOA request instead.
    id: custodyId, allTeams: input.allTeams === true, kind: 'agent_grant', agentGrantRequestId: requestId, assuranceId: `agent_grant:${requestId}`,
    ...(input.teamAvatarUpload ? { teamAvatarUpload: true } : {}),
    clientDomain: settings.sourceDomain, subject: identity.subject, organizationId: identity.organizationId,
    teamId: identity.teamId, tokenVersion: identity.tokenVersion, ciphertext: sealed.ciphertext, iv: sealed.iv,
    authTag: sealed.authTag, expiresAt: issued.expiresAt,
  } })
  return { identity: { ...identity, assuranceCredentialId: custodyId }, expiresAt: issued.expiresAt }
}

const handleOf = (deps: AgentGrantDeps, row: UoaAssuranceCredential): string =>
  decryptWithKeyRing(toEncryptionKeyRing(deps.encryptionKeyRing), 'uoa.assurance',
    { ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag }).plaintext

/**
 * Ask UOA whether the grant still stands and read the person's current role. `touch` only for the
 * program's own call or refresh. An allowed answer moves the custody deadline forward, never back.
 */
export const renewAgentConnectionGrant = async (
  prisma: Pick<PrismaClient, 'uoaAssuranceCredential'>,
  deps: AgentGrantDeps,
  row: UoaAssuranceCredential,
  touch: boolean,
  options?: { connectionOnly?: boolean; listTeams?: boolean; target?: { organizationId: string; teamId: string } },
): Promise<GrantRenewal> => {
  const settings = agentGrantSettings(deps)
  if (!settings || row.kind !== 'agent_grant' || !row.agentGrantRequestId) return { status: 'denied' }
  let renewal: UoaAgentGrantRenewal
  try {
    renewal = await renewUoaAgentGrant(settings, { handle: handleOf(deps, row), requestId: row.agentGrantRequestId,
      touch, ...options }, deps.request)
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError && error.statusCode < 500 && error.statusCode !== 408
      && error.statusCode !== 429) return { status: 'denied' }
    return { status: 'unavailable' }
  }
  await prisma.uoaAssuranceCredential.updateMany({
    where: { id: row.id, revokedAt: null, expiresAt: { lt: renewal.expiresAt } },
    data: { expiresAt: renewal.expiresAt },
  })
  return { status: 'allowed', renewal }
}

/** Best effort after the local revoke: UOA also ends every grant the credential held. */
export const revokeAgentConnectionGrants = async (
  prisma: Pick<PrismaClient, 'uoaAssuranceCredential'>,
  deps: AgentGrantDeps,
  custodyIds: string[],
): Promise<void> => {
  const settings = agentGrantSettings(deps)
  const rows = custodyIds.length === 0 ? [] : await prisma.uoaAssuranceCredential.findMany({
    where: { id: { in: custodyIds }, kind: 'agent_grant' } })
  for (const row of rows) {
    await prisma.uoaAssuranceCredential.updateMany({ where: { id: row.id, revokedAt: null },
      data: { revokedAt: new Date() } })
    if (!settings || !row.agentGrantRequestId) continue
    try {
      await revokeUoaAgentGrant(settings, { handle: handleOf(deps, row), requestId: row.agentGrantRequestId },
        deps.request)
    } catch (error) {
      // The local custody is already revoked, so Nessie can no longer use the grant; UOA's own
      // idle clock ends it. Logged so a persistent failure is visible.
      console.warn('[mcp-agent] UOA did not confirm an agent grant revocation', { custodyId: row.id,
        error: error instanceof Error ? error.message : String(error) })
    }
  }
}

const custodyIdOf = (identity: unknown): string | null => {
  const id = identity && typeof identity === 'object'
    ? (identity as { assuranceCredentialId?: unknown }).assuranceCredentialId : undefined
  return typeof id === 'string' ? id : null
}

/** After a credential is revoked locally, end every UOA grant it held (its own team and the others). */
export const endAgentCredentialGrants = async (
  prisma: Pick<PrismaClient, 'agentAccessCredential' | 'uoaAssuranceCredential'>,
  deps: AgentGrantDeps | undefined,
  credentialIds: string[],
): Promise<void> => {
  if (!deps || credentialIds.length === 0) return
  const credentials = await prisma.agentAccessCredential.findMany({
    where: { id: { in: credentialIds } },
    select: { uoaIdentity: true, teams: true },
  })
  const custodyIds = credentials.flatMap((row) => [
    ...(custodyIdOf(row.uoaIdentity) ? [custodyIdOf(row.uoaIdentity)!] : []),
    ...parseAgentAccessCredentialTeams(row.teams).flatMap((team) => custodyIdOf(team.uoaIdentity) ?? []),
  ])
  await revokeAgentConnectionGrants(prisma, deps, custodyIds)
}
