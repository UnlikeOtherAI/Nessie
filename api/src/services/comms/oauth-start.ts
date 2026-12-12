import { captureSavedActorAuthority } from '@nessie/runtime'
import {
  CommsConnectionStartResponseSchema,
  captureActorAuthorityReference,
  type AuthorizedActionContext,
  type CommsConnectionStartRequest,
  type CommsProvider,
  type NativeCommsReturn,
} from '@nessie/schemas'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'

import { PublicOriginConfigError } from '../../lib/public-origin.js'
import type { RouteDeps } from '../../routes/types.js'
import {
  buildAuthorizeUrl,
  commsCallbackAtOrigin,
  generateOAuthNonce,
  generateOAuthStateToken,
  generatePkcePair,
  getCommsOAuthConfig,
  isCommsProviderConnectable,
  resolveStartCapabilities,
} from '../../routes/comms/oauth-config.js'
import { GmailTransferError, recipientTransfer, transferMailCapabilities } from '../../routes/comms/gmail-transfer.js'
import { resolveCommsReturnUrl } from '../../routes/comms/return-address.js'
import { UoaRosterUnavailableError } from '../uoa-org-roster.js'
import { CommsChannelError } from './channel-error.js'

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000

/**
 * What the callback needs to finish a flow it did not start. Everything here is
 * server-authored at `/start`; nothing is read from the callback query string
 * except the opaque code and state.
 */
export type CommsOAuthStatePayload = {
  mailboxTransferId?: string
  createdConnectionId?: string
  authorizationOrigin?: AuthorizedActionContext
  redirectUri?: string
  /** The team the flow was started in: the account becomes that team's. */
  teamId?: string
  codeVerifier?: string | null
  /** OIDC nonce for a provider that returns an id_token identity assertion. */
  nonce?: string | null
  /** The connection this flow is re-authorizing, when it is not a first connect. */
  targetConnectionId?: string | null
  /**
   * The provider account that must come back. Without this the callback
   * persists whichever account finished consent, so adding Calendar to a work
   * account while signed into a personal one silently re-points the mailbox.
   */
  expectedAccountId?: string | null
  /** Capability ids asked for, recorded so the UI can show asked-but-declined. */
  capabilities?: string[]
  /** An address of the team's own app to come back to (`return-address.ts`), checked at `/start`. */
  returnTo?: string | null
  nativeReturn?: NativeCommsReturn
}

export const startCommsOAuth = async (
  deps: Pick<RouteDeps, 'prisma' | 'config'> & Partial<Pick<RouteDeps, 'teamHostBaseDomain'>>,
  actorContext: AuthorizedActionContext,
  provider: CommsProvider, body: CommsConnectionStartRequest, publicOrigin: () => string,
) => {
  const { prisma, config } = deps
  const oauthConfig = getCommsOAuthConfig(provider, {
    slackPostingEnabled: config.integrations.slackPostingEnabled,
  })
  if (!oauthConfig) {
    throw new CommsChannelError(
      501,
      'NOT_IMPLEMENTED',
      `Connecting ${provider} is not available yet`,
    )
  }

  // Deployment configuration, not a fault: 503 so the browser can say what
  // is actually wrong instead of offering a retry that cannot succeed. The
  // whole registration is checked here rather than the client id alone,
  // because a half-configured provider would otherwise reach the provider's
  // consent screen and only fail on the way back.
  const clientId = process.env[oauthConfig.clientIdEnv]
  if (!clientId || !isCommsProviderConnectable(provider)) {
    throw new CommsChannelError(
      503,
      'PROVIDER_NOT_CONFIGURED',
      `${provider} sign-in is not set up on this server`,
    )
  }

  // Google and Microsoft each have a capability catalog; another provider
  // naming capabilities, or a provider naming another's, is a caller error
  // rather than a silently ignored field.
  let transfer
  if (body.mailboxTransferId) {
    if (provider !== 'google' || actorContext.actor.actorType !== 'user' || actorContext.actionContext.agentCredentialId
      || body.capabilities || body.connectionId || body.loginHint) {
      throw new CommsChannelError(400, 'INVALID_TRANSFER', 'Open the transfer request in your own account settings.')
    }
    try {
      transfer = await recipientTransfer(prisma, { organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant), userId: actorContext.actor.actorId }, body.mailboxTransferId)
    } catch (error) {
      if (!(error instanceof GmailTransferError)) throw error
      throw new CommsChannelError(404, 'NOT_FOUND', 'This transfer is no longer available.')
    }
  }
  const requested = resolveStartCapabilities(
    provider, transfer ? transferMailCapabilities(transfer.source) : body.capabilities,
  )
  if (!requested.ok && requested.notApproved) {
    throw new CommsChannelError(
      400,
      'CAPABILITY_NOT_APPROVED',
      'This Nessie installation is not enabled for one of those Google permissions yet.',
    )
  }
  if (!requested.ok) {
    throw new CommsChannelError(
      400,
      'VALIDATION_ERROR',
      `${provider} does not support these capabilities`,
    )
  }

  // Re-authorizing an existing connection: load it first so the request can
  // ask for the union of what it already holds, and so the callback can
  // verify the same account came back.
  let target: {
    id: string
    externalUserId: string
    providerAccountId: string | null
    grantedScopes: string[]
  } | null = null
  // A person's account is connected in, and belongs to, the selected team.
  const teamId = selectedTeamIdOf(actorContext.tenant)
  if (!isSelectedTeam(actorContext.tenant.teamId)) {
    throw new CommsChannelError(409, 'TEAM_REQUIRED', 'Choose a team before connecting an account.')
  }
  let returnTo: string | null = null
  if (body.returnTo) {
    try {
      returnTo = await resolveCommsReturnUrl(deps, teamId, body.returnTo)
    } catch (error) {
      if (!(error instanceof UoaRosterUnavailableError)) throw error
      throw new CommsChannelError(503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'This address could not be verified. Please retry.')
    }
    if (!returnTo) {
      throw new CommsChannelError(400, 'RETURN_ADDRESS_REFUSED', 'A sign-in can return only to an address of this team’s own app.')
    }
  }
  if (body.connectionId) {
    const row = await prisma.commsConnection.findFirst({
      where: {
        id: body.connectionId,
        organizationId: actorContext.tenant.organizationId,
        ownerUserId: actorContext.actor.actorId,
        provider,
        teamId,
      },
      select: {
        id: true,
        externalUserId: true,
        providerAccountId: true,
        grantedScopes: true,
      },
    })
    if (!row) {
      throw new CommsChannelError(404, 'NOT_FOUND', 'Connection not found')
    }
    target = {
      id: row.id,
      externalUserId: row.externalUserId,
      providerAccountId: row.providerAccountId,
      grantedScopes: Array.isArray(row.grantedScopes)
        ? row.grantedScopes.filter(
            (entry): entry is string => typeof entry === 'string',
          )
        : [],
    }
  }

  const capabilities = requested.capabilities
  // Incremental authorization: ask for the union so a grant never narrows
  // what the connection already holds. `include_granted_scopes` makes Google
  // return the union regardless; Microsoft's v2 endpoint adds new scopes to
  // the consent already given. Asking for it explicitly keeps the consent
  // screen honest about what the connection will end up with.
  const scopes = requested.scopes
    ? [...new Set([...(target?.grantedScopes ?? []), ...requested.scopes])]
    : undefined

  const pkce = oauthConfig.usePkce ? generatePkcePair() : undefined
  const nonce = oauthConfig.useNonce ? generateOAuthNonce() : undefined
  const state = generateOAuthStateToken()
  // Resolve the public origin before minting the state row: a missing
  // api.publicUrl in a non-local deployment must fail here, not after a
  // state token bound to a wrong redirect URI has been persisted.
  let redirectUri: string
  try {
    redirectUri = commsCallbackAtOrigin(publicOrigin(), provider)
  } catch (error) {
    if (error instanceof PublicOriginConfigError) {
      throw new CommsChannelError(
        500,
        'PUBLIC_ORIGIN_NOT_CONFIGURED',
        'The server cannot determine its public origin; set '
          + 'NESSIE_API_PUBLIC_URL to the public origin of this API '
          + '(required outside local mode)',
      )
    }
    throw error
  }

  const captured = await captureSavedActorAuthority(prisma, {
    organizationId: actorContext.tenant.organizationId, teamId, userId: actorContext.actor.actorId,
  }, actorContext)
  if (captured.decision.status !== 'allowed') throw new CommsChannelError(captured.decision.status === 'unavailable' ? 503 : 403, 'SOURCE_AUTHORITY_REQUIRED',
    'Sign in again before connecting this account.')
  const payload: CommsOAuthStatePayload = {
    authorizationOrigin: captureActorAuthorityReference(actorContext),
    redirectUri,
    teamId,
    codeVerifier: pkce?.codeVerifier ?? null,
    nonce: nonce ?? null,
    targetConnectionId: target?.id ?? null,
    expectedAccountId: transfer?.source.providerAccountId ?? target?.providerAccountId ?? null,
    ...(transfer ? { mailboxTransferId: transfer.id } : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(returnTo ? { returnTo } : {}),
    ...(body.nativeReturn ? { nativeReturn: body.nativeReturn } : {}),
  }
  await prisma.ephemeralAuthToken.create({
    data: {
      kind: 'comms_oauth_state',
      lookupKey: state,
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
      subjectId: provider,
      payload,
      expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
    },
  })

  const authorizeUrl = buildAuthorizeUrl({
    config: oauthConfig,
    clientId,
    redirectUri,
    state,
    codeChallenge: pkce?.codeChallenge,
    nonce,
    ...(scopes ? { scopes } : {}),
    // A first connect must re-prompt so Google issues a refresh token; an
    // incremental add already has one and does not need the extra screen.
    forceConsent: !target,
    // A reauthorization hint must be the persisted account, not caller
    // input. On first connect, the entered email only helps choose the right
    // provider account; callback identity proof remains authoritative.
    ...(transfer ? { loginHint: transfer.source.externalUserId, separateGrant: true } : target
      ? { loginHint: target.externalUserId }
      : body.loginHint ? { loginHint: body.loginHint } : {}),
  })
  return CommsConnectionStartResponseSchema.parse({ authorizeUrl })
}
