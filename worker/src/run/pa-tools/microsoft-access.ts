import { MicrosoftApiError, type FetchLike } from '@nessie/comms-microsoft'
import type { GoogleScopeRequestRemedy, MicrosoftCapabilityId } from '@nessie/schemas'
import {
  CommsCredentialCoordinatorError,
  graphFetch,
  GraphBodyTooLargeError,
  loadUserMicrosoftCommsCredential,
  markCommsConnectionNeedsReauthorization,
} from '@nessie/team-admin'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { requestProviderCapability } from './provider-scope-request.js'

/**
 * Shared plumbing for every Microsoft 365 tool: who the call acts as, the one
 * credential chokepoint, how a missing account or permission becomes an
 * in-chat request, how a read is recorded so the reply cannot launder a
 * person's mail, chats or files into a shared room, and how a Graph refusal
 * becomes words. The same rules as Google (docs/standards/microsoft-365.md).
 */

/** A test passes its own Graph stand-in; production uses the pinned transport. */
export type GraphDependencies = { fetch?: FetchLike }

export const graphTransport = (dependencies: GraphDependencies): FetchLike => dependencies.fetch ?? graphFetch

/** Where a person connects Microsoft and grants or blocks its permissions. */
export const MICROSOFT_365_PAGE = '/admin/apps/integrations/microsoft-365'

/**
 * The person a Microsoft tool acts as: the requester on a live turn, or the
 * captured launch-origin user of a schedule they set up — the same
 * `effectiveUserId` the Google tools use. Writes are approved separately.
 */
export const resolveMicrosoftActingUserId = (context: BuiltinToolRuntimeContext): string => {
  const userId = resolveEffectiveUserId(context)
  if (!userId) {
    throw new Error('I can only reach your Microsoft account when a person asks me directly, '
      + 'or on a schedule somebody set up under their own account.')
  }
  return userId
}

/**
 * The obligation sits on the READ, in the same change as the read: an empty
 * basis means unrestricted, so a read that forgets this publishes a person's
 * calendar, chats or files to whoever can see the destination.
 */
export const recordMicrosoftRead = (context: BuiltinToolRuntimeContext, ownerUserId: string): void => {
  context.consumedSources?.add({ scopeType: 'user', scopeId: ownerUserId })
}

const CAPABILITY_ASK: Record<MicrosoftCapabilityId, string> = {
  'mail.read': 'read your Outlook mail',
  'mail.write': 'draft and organise your Outlook mail',
  'mail.send': 'send Outlook mail as you',
  'calendar.read': 'read your Outlook calendar',
  'calendar.write': 'manage your Outlook calendar events',
  'teams.teams.read': 'see your Teams teams and channels',
  'teams.channels.read': 'read your Teams channel messages',
  'teams.channels.send': 'post in Teams channels as you',
  'teams.chats.read': 'read your Teams chats',
  'teams.chats.send': 'send Teams chat messages as you',
  'teams.meetings.create': 'create Teams meeting links',
  'onedrive.read': 'read your OneDrive files',
  'sharepoint.read': 'read SharePoint sites',
  'excel.write': 'change your Excel workbooks',
}

export const requestMicrosoftCapability = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: MicrosoftCapabilityId,
  ownerUserId: string,
  remedy: GoogleScopeRequestRemedy,
): Promise<string> => {
  recordMicrosoftRead(context, ownerUserId)
  return requestProviderCapability(context, {
    ask: CAPABILITY_ASK[capabilityId],
    card: { kind: 'microsoft_scope_request', capabilityId, remedy },
    ownerUserId,
    providerName: 'Microsoft',
    remedy,
    settingsPath: MICROSOFT_365_PAGE,
  })
}

/** A credential refusal as words a person can act on, raising the card where it helps. */
export const explainMicrosoftCredentialFailure = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: MicrosoftCapabilityId,
  ownerUserId: string,
  error: unknown,
): Promise<never> => {
  if (!(error instanceof CommsCredentialCoordinatorError)) throw error
  if (error.code === 'CONNECTION_NOT_FOUND' || error.code === 'CREDENTIAL_MISSING') {
    throw new Error(await requestMicrosoftCapability(context, capabilityId, ownerUserId, 'connect'))
  }
  if (error.code === 'SCOPE_MISSING') {
    throw new Error(await requestMicrosoftCapability(context, capabilityId, ownerUserId, 'grant'))
  }
  if (error.code === 'CAPABILITY_BLOCKED') {
    throw new Error(`You have switched off "${CAPABILITY_ASK[capabilityId]}" for this account. `
      + `Turn it back on at ${MICROSOFT_365_PAGE} and ask me again.`)
  }
  if (error.code === 'NEEDS_REAUTHORIZATION') {
    throw new Error(`Your Microsoft connection needs signing in again. Open ${MICROSOFT_365_PAGE}, `
      + 'sign in with Microsoft, then ask me again.')
  }
  throw new Error('You have more than one Microsoft account connected. Disconnect the one you do not want '
    + `used at ${MICROSOFT_365_PAGE}, then ask me again.`)
}

export type MicrosoftToolCredential = { accessToken: string; connectionId: string; ownerUserId: string }

/**
 * The acting person's one Microsoft account that holds `capabilityId`, fresh.
 * Fails closed: no account, a missing or blocked permission, an account that
 * needs signing in again or two qualifying accounts each refuse, in words.
 */
export const microsoftCredentialFor = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: MicrosoftCapabilityId,
): Promise<MicrosoftToolCredential> => {
  const userId = resolveMicrosoftActingUserId(context)
  try {
    const credential = await loadUserMicrosoftCommsCredential(context.prisma, {
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      userId,
      capabilityId,
      encryptionSecret: resolveWorkerAtRestKeyRing(),
    })
    return {
      accessToken: credential.credential.accessToken,
      connectionId: credential.id,
      ownerUserId: credential.ownerUserId,
    }
  } catch (error) {
    return explainMicrosoftCredentialFailure(context, capabilityId, userId, error)
  }
}

/**
 * Run one Graph call and turn its refusal into words. A rejected token marks
 * the connection for signing in again, as the sync does; nothing of Graph's
 * own error text reaches the model.
 */
export const withGraph = async <T>(
  context: BuiltinToolRuntimeContext,
  credential: MicrosoftToolCredential,
  call: () => Promise<T>,
): Promise<T> => {
  try {
    return await call()
  } catch (error) {
    if (error instanceof GraphBodyTooLargeError) {
      throw new Error(`That file is larger than ${error.maxBytes} bytes, so I cannot read it here.`)
    }
    if (!(error instanceof MicrosoftApiError)) throw error
    if (error.needsReauthorization) {
      await markCommsConnectionNeedsReauthorization(context.prisma, credential.connectionId)
      throw new Error(`Microsoft no longer accepts this connection. Open ${MICROSOFT_365_PAGE}, sign in with `
        + 'Microsoft again, then ask me again.')
    }
    if (error.status === 404) throw new Error('Microsoft could not find that. Check the id from the listing.')
    if (error.status === 403 || error.authorizationBlocked) {
      throw new Error('Microsoft refused this for your account. Your organisation may not allow it, an '
        + 'administrator may need to approve Nessie, or it needs a work or school account.')
    }
    if (error.retryable) throw new Error('Microsoft is busy right now. Try again shortly.')
    throw new Error('Microsoft refused the request. Check the ids and values, or whether your account '
      + 'type supports it (Teams and Excel need a work or school account).')
  }
}
