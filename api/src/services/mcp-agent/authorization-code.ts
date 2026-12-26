import {
  CHATGPT_MCP_PATH, CHATGPT_MCP_SCOPES, isThisResource, matchesMcpAudience, mcpAudience, mcpResourceTeam,
} from './resource.js'
export { isThisResource } from './resource.js'
import { UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { createHash, timingSafeEqual } from 'node:crypto'
import { AgentAccessScope, type AgentOAuthClient, type Prisma, type PrismaClient } from '@prisma/client'

import { mintAgentAccessCredential, type MintedAgentCredential } from './agent-credential.js'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { DelegatedCredentialAuthorityError } from '../uoa-delegated-credential-authority.js'
import { UoaSessionIdentitySchema } from '@nessie/schemas'
import { endAgentCredentialGrants, issueAgentConnectionGrant, type AgentGrantDeps } from './agent-connection-grant.js'
import { hashAuthorizationCode } from './authorization-decision.js'
import { mintMailboxGrants } from './mailbox-grants.js'
import { APPROVAL_ACCESS_SCOPES } from '../../mcp/scopes.js'

/**
 * The OAuth 2.1 authorization-code grant with PKCE — how ChatGPT, Claude and
 * Claude Code get a credential.
 *
 * Those clients can open a browser, and the MCP authorization profile is the
 * only way they authenticate: they cannot be handed a pasted bearer token. So
 * the person's browser comes to Nessie's consent screen, the person allows or
 * refuses there, and the client receives a one-time code at the redirect URI it
 * registered — a code worth nothing without the PKCE verifier only that client
 * holds.
 *
 * The request is recorded before anybody decides on it, exactly as a device
 * pairing is: the consent screen reads it back by id, so nothing the browser
 * carries between the two is trusted, and the decision is the same conditional
 * write the device grant uses (`decideAgentAuthorization`).
 */

/** Ten minutes to decide, the device grant's window too; signing in fits inside it. */
export const AUTHORIZATION_REQUEST_TTL_MS = 10 * 60_000

const ALL_SCOPES = Object.keys(AgentAccessScope) as AgentAccessScope[]
// Coding history and execution must be requested by name and approved separately.
// An older client omitting scope must not silently ask for either new permission.
// `mail_read` stays requested by such a client: the consent screen offers it
// unticked with an empty mailbox selection, so nothing is granted unless the
// person chooses it and the mailboxes it may read.
const DEFAULT_SCOPES = ALL_SCOPES.filter(scope =>
  scope !== 'coding_sessions_read' && scope !== 'coding_sessions_execute'
  && scope !== 'finance_read' && scope !== 'finance_write' && !APPROVAL_ACCESS_SCOPES.includes(scope))

/** RFC 7636 §4.1: 43–128 characters from the unreserved set. */
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/

/** An S256 challenge is the base64url SHA-256 of a verifier: always 43 characters. */
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9\-_]{43}$/

export type AuthorizationRequestRefusal = {
  error: 'invalid_request' | 'invalid_scope' | 'invalid_target' | 'unsupported_response_type'
  error_description: string
}

/**
 * The Nessie scopes a `scope` parameter names.
 *
 * Names this server does not define are ignored rather than refused: clients
 * routinely add `openid` or `offline_access` on their own, and RFC 6749 §3.3
 * lets the server grant a different set, which the token response then states.
 * A request naming none of ours asks for the existing workspace scopes, which
 * the person narrows on the consent screen. Coding, Finance and approval scopes require explicit names.
 */
export const requestedScopesOf = (scope: unknown): AgentAccessScope[] => {
  const named = typeof scope === 'string'
    ? scope.split(/\s+/).filter((value): value is AgentAccessScope =>
        (ALL_SCOPES as string[]).includes(value))
    : []
  return named.length > 0 ? ALL_SCOPES.filter((value) => named.includes(value)) : DEFAULT_SCOPES
}

/**
 * Validate an authorization request whose client and redirect URI are already
 * known to be genuine, and record it for the consent screen.
 *
 * Everything checked here can be reported back to the client through its
 * redirect URI, which is why the client and the URI are checked first and
 * elsewhere: an error for an unverified redirect must never be sent to it.
 */
export const startOAuthAuthorization = async (
  prisma: PrismaClient,
  input: {
    client: AgentOAuthClient
    query: Record<string, unknown>
    redirectUri: string
    resourceOrigins: readonly string[]
  },
): Promise<{ requestId: string } | AuthorizationRequestRefusal> => {
  const { query } = input
  if (query.response_type !== 'code') {
    return {
      error: 'unsupported_response_type',
      error_description: 'Only response_type=code is supported.',
    }
  }
  if (query.code_challenge_method !== 'S256'
    || typeof query.code_challenge !== 'string'
    || !CODE_CHALLENGE_PATTERN.test(query.code_challenge)) {
    return {
      error: 'invalid_request',
      error_description: 'PKCE is required, with code_challenge_method=S256.',
    }
  }
  if (query.state !== undefined && (typeof query.state !== 'string' || query.state.length > 2048)) {
    return { error: 'invalid_request', error_description: 'state must be a string of at most 2048 characters.' }
  }
  if (query.resource !== undefined
    && (typeof query.resource !== 'string' || !isThisResource(query.resource, input.resourceOrigins))) {
    return { error: 'invalid_target', error_description: 'resource must name this MCP server.' }
  }

  let requestedScopes = requestedScopesOf(query.scope)
  if (typeof query.resource === 'string' && new URL(query.resource).pathname === CHATGPT_MCP_PATH) {
    const named = typeof query.scope === 'string' ? query.scope.split(/\s+/).filter(Boolean) : []
    requestedScopes = CHATGPT_MCP_SCOPES.filter(scope =>
      named.length ? named.includes(scope) : scope.endsWith('_read') && scope !== 'coding_sessions_read')
    if (!requestedScopes.length || (query.scope !== undefined && typeof query.scope !== 'string')) {
      return { error: 'invalid_scope', error_description: 'Request a scope supported by the ChatGPT MCP resource.' }
    }
  }
  const request = await prisma.agentAuthorizationRequest.create({
    data: {
      clientName: input.client.clientName,
      codeChallenge: query.code_challenge,
      expiresAt: new Date(Date.now() + AUTHORIZATION_REQUEST_TTL_MS),
      grant: 'authorization_code',
      oauthClientId: input.client.id,
      ...(typeof query.state === 'string' ? { oauthState: query.state } : {}),
      redirectUri: input.redirectUri,
      requestedScopes,
      ...(typeof query.resource === 'string' ? { resource: query.resource } : {}),
    },
    select: { id: true },
  })
  return { requestId: request.id }
}

export type PendingOAuthAuthorization = {
  clientName: string
  id: string
  /** Allowed already, and adding further teams (authorization-teams.ts). */
  inProgress: boolean
  allTeams: boolean
  chatgpt: boolean
  /** Where the code goes. The consent screen names its host (MCP spec §Open Redirection). */
  redirectUri: string
  requestedScopes: AgentAccessScope[]
  resourceTeamId: string | null
}

/**
 * The pending request behind a consent-screen id, or null for anything a person
 * should not be asked about — unknown, already decided, expired — so the screen
 * gives one honest answer for all three, as the device grant's lookup does.
 */
export const loadPendingOAuthAuthorization = async (
  prisma: PrismaClient,
  requestId: string,
  /** The person asking. An approval already in progress is theirs alone. */
  userId: string,
): Promise<PendingOAuthAuthorization | null> => {
  const request = await prisma.agentAuthorizationRequest.findFirst({
    select: {
      approvedByUserId: true,
      clientName: true,
      expiresAt: true,
      id: true,
      redirectUri: true,
      resource: true, allTeams: true, requestedScopes: true,
      status: true,
    },
    where: { grant: 'authorization_code', id: requestId },
  })
  if (!request || request.status !== 'pending' || !request.redirectUri) return null
  if (request.approvedByUserId !== null && request.approvedByUserId !== userId) return null
  if (request.expiresAt.getTime() <= Date.now()) return null
  return {
    clientName: request.clientName,
    id: request.id,
    inProgress: request.approvedByUserId !== null,
    redirectUri: request.redirectUri,
    requestedScopes: request.requestedScopes,
    allTeams: request.allTeams,
    chatgpt: !!request.resource && new URL(request.resource).pathname === CHATGPT_MCP_PATH,
    resourceTeamId: request.resource ? mcpResourceTeam(request.resource) : null,
  }
}

/**
 * Where the person's browser goes once they have decided: the client's own
 * redirect URI, carrying the code or the refusal, the client's `state`, and
 * this server's `iss` (RFC 9207) so a client talking to several servers can
 * tell which one answered.
 */
export const authorizationRedirect = (
  input: {
    issuer: string
    redirectUri: string
    state: string | null
  },
  result: { code: string } | { error: string; error_description?: string },
): string => {
  const url = new URL(input.redirectUri)
  if ('code' in result) {
    url.searchParams.set('code', result.code)
  } else {
    url.searchParams.set('error', result.error)
    if (result.error_description) url.searchParams.set('error_description', result.error_description)
  }
  if (input.state !== null) url.searchParams.set('state', input.state)
  url.searchParams.set('iss', input.issuer)
  return url.toString()
}

/** The redirect for a decided request, read back from what was recorded. */
export const decisionRedirect = async (
  prisma: PrismaClient,
  input: { issuer: string; requestId: string },
  result: { code: string } | { error: string; error_description?: string },
): Promise<string | null> => {
  const request = await prisma.agentAuthorizationRequest.findUnique({
    select: { oauthState: true, redirectUri: true },
    where: { id: input.requestId },
  })
  if (!request?.redirectUri) return null
  return authorizationRedirect(
    { issuer: input.issuer, redirectUri: request.redirectUri, state: request.oauthState },
    result,
  )
}

export type CodeExchangeResult =
  | { credential: MintedAgentCredential; kind: 'issued' }
  | { description: string; kind: 'invalid_grant' | 'invalid_request' | 'invalid_target' | 'temporarily_unavailable' }

const s256 = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url')

/**
 * Exchange a one-time code for a credential (OAuth 2.1 §4.1.3).
 *
 * The code is bound to the client it was issued to, the redirect URI it was
 * sent to and the PKCE challenge the client committed to before the person
 * ever saw the consent screen. A code presented a second time is evidence that
 * somebody else holds a copy, so the credential it produced is revoked.
 */
export const exchangeAuthorizationCode = async (
  prisma: PrismaClient,
  input: {
    client: AgentOAuthClient
    code: string
    codeVerifier: unknown
    redirectUri: unknown
    resource: unknown
    resourceOrigins: readonly string[]
  },
  authorize = authorizeUoaRequest,
  grantDeps?: AgentGrantDeps,
): Promise<CodeExchangeResult> => {
  const invalid = (description: string): CodeExchangeResult => ({ description, kind: 'invalid_grant' })

  if (typeof input.codeVerifier !== 'string' || !CODE_VERIFIER_PATTERN.test(input.codeVerifier)) {
    return { description: 'code_verifier is required.', kind: 'invalid_request' }
  }
  const request = await prisma.agentAuthorizationRequest.findUnique({
    where: { authorizationCodeHash: hashAuthorizationCode(input.code) },
  })
  if (!request || request.grant !== 'authorization_code' || request.oauthClientId !== input.client.id) {
    return invalid('The authorization code is not valid.')
  }
  if (request.redeemedAt) {
    if (request.credentialId) {
      await prisma.agentAccessCredential.updateMany({
        data: { revokedAt: new Date() },
        where: { id: request.credentialId, revokedAt: null },
      })
      await endAgentCredentialGrants(prisma, grantDeps, [request.credentialId])
    }
    return invalid('The authorization code was already used.')
  }
  if (!request.authorizationCodeExpiresAt || request.authorizationCodeExpiresAt.getTime() <= Date.now()) {
    return invalid('The authorization code has expired.')
  }
  if (input.redirectUri !== undefined && input.redirectUri !== request.redirectUri) {
    return invalid('redirect_uri does not match the authorization request.')
  }
  if (!request.codeChallenge) {
    return invalid('code_verifier does not match the code challenge.')
  }
  const actualChallenge = Buffer.from(s256(input.codeVerifier), 'utf8')
  const expectedChallenge = Buffer.from(request.codeChallenge, 'utf8')
  if (actualChallenge.length !== expectedChallenge.length || !timingSafeEqual(actualChallenge, expectedChallenge)) {
    return invalid('code_verifier does not match the code challenge.')
  }
  if (input.resource !== undefined
    && (typeof input.resource !== 'string' || !isThisResource(input.resource, input.resourceOrigins))) {
    return { description: 'resource must name this MCP server.', kind: 'invalid_target' }
  }
  const resourceTeamId = request.resource ? mcpResourceTeam(request.resource) : null
  let resourceOrigin = request.resource ? mcpAudience(request.resource) : null
  if (typeof input.resource === 'string') {
    const audience = mcpAudience(input.resource)
    if (mcpResourceTeam(input.resource) !== resourceTeamId || !matchesMcpAudience(resourceOrigin, audience)) {
      return { description: 'The resource must match the authorization request.', kind: 'invalid_target' }
    }
    resourceOrigin = audience
  }
  if (
    request.status !== 'approved'
    || !request.approvedByUserId
    || !request.approvedOrganizationId
    || !request.approvedProjectId
  ) {
    return invalid('The authorization code is not valid.')
  }

  const grant = { organizationId: request.approvedOrganizationId,
    projectId: request.approvedProjectId, userId: request.approvedByUserId }
  try {
    // Issuance, team grants and the one-time claim commit together. A temporary
    // authority failure leaves this approved code available for the client's retry.
    return await prisma.$transaction(async (tx): Promise<CodeExchangeResult> => {
      const claimed = await tx.agentAuthorizationRequest.updateMany({
        data: { redeemedAt: new Date() },
        where: { id: request.id, redeemedAt: null, status: 'approved',
          authorizationCodeExpiresAt: { gt: new Date() } },
      })
      if (claimed.count !== 1) return invalid('The authorization code was already used.')

      const credential = await mintAgentAccessCredential(tx, {
        allTeams: request.allTeams, teamAvatarUpload: request.teamAvatarUpload, resourceOrigin, resourceTeamId,
        label: request.clientName,
        oauthClientId: input.client.id,
        organizationId: grant.organizationId,
        projectId: grant.projectId,
        scopes: request.approvedScopes,
        teamId: request.approvedTeamId,
        uoaIdentity: request.approvedUoaIdentity,
        userId: grant.userId,
        ...(grantDeps ? { grant: { deps: grantDeps, approvalId: request.id } } : {}),
      }, authorize)
      await tx.agentAuthorizationRequest.update({
        data: { credentialId: credential.credential.id },
        where: { id: request.id },
      })
      // The further teams the approver recorded, each with its own project and
      // UOA identity, become the credential's.
      const teams = await copyAuthorizationTeams(tx, request.id, credential.credential.id, grantDeps)
      // The mailboxes the person selected in each of those teams, while each still is what they saw.
      await mintMailboxGrants(tx, {
        credentialId: credential.credential.id,
        requestId: request.id,
        scopes: credential.credential.scopes,
        teamIds: [...(request.approvedTeamId ? [request.approvedTeamId] : []), ...teams.map(({ teamId }) => teamId)],
      })
      return { credential, kind: 'issued' }
    }, { timeout: 30_000 })
  } catch (error) {
    if (error instanceof UoaOrgRequestUnavailableError) return { kind: 'temporarily_unavailable', description: 'Retry the token exchange.' }
    if (error instanceof DelegatedCredentialAuthorityError) {
      return error.code === 'UOA_AUTHORIZATION_UNAVAILABLE'
        ? { kind: 'temporarily_unavailable', description: 'UnlikeOtherAI could not verify access. Retry the token exchange.' }
        : invalid(request.teamAvatarUpload
          ? 'UnlikeOtherAI could not grant permission to replace the team avatar. Check your team access and reconnect.'
          : 'The approved access is no longer valid. Connect Nessie again.')
    }
    throw error
  }
}

export const copyAuthorizationTeams = async (
  tx: Prisma.TransactionClient, requestId: string, credentialId: string, grantDeps?: AgentGrantDeps,
) => {
  const teams = await tx.agentAuthorizationTeam.findMany({ where: { requestId } })
  // Each further team holds its own grant, issued from the session recorded in that team.
  const teamIdentities = await Promise.all(teams.map(async (team) => {
    const identity = UoaSessionIdentitySchema.safeParse(team.uoaIdentity)
    if (!grantDeps || !identity.success) return team.uoaIdentity
    const granted = await issueAgentConnectionGrant(tx, grantDeps, { identity: identity.data,
      approvalId: requestId, connectionId: credentialId })
    return granted?.identity ?? team.uoaIdentity
  }))
  if (teams.length > 0) {
    const projects = await tx.project.findMany({ where: { id: { in: teams.map(team => team.projectId) } },
      select: { organizationId: true }, distinct: ['organizationId'] })
    await tx.agentAccessCredential.update({ where: { id: credentialId },
      data: { reachedOrgIds: projects.map(project => project.organizationId) } })
    await tx.agentAccessCredentialTeam.createMany({
      data: teams.map((team, index) => ({
        credentialId,
        projectId: team.projectId,
        teamId: team.teamId,
        ...(teamIdentities[index] === null ? {} : { uoaIdentity: teamIdentities[index] as never }),
      })),
      skipDuplicates: true,
    })
  }
  return teams
}
