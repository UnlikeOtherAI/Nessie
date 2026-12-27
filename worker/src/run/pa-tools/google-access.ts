import { type GoogleCapabilityId, type GoogleScopeRequestRemedy } from '@nessie/schemas'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'
import { CommsCredentialCoordinatorError, GmailDraftError, loadUserGoogleCommsCredential } from '@nessie/team-admin'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { requestProviderCapability } from './provider-scope-request.js'
import { GOOGLE_SETTINGS_LINK } from './settings-links.js'

/**
 * Shared plumbing for every Gmail and Calendar tool: who the call acts as, how
 * a missing permission becomes an in-chat request rather than a dead end, and
 * how a read is recorded so the reply cannot launder private mail into a
 * shared room.
 */

/**
 * The person a Google tool acts as.
 *
 * This is `effectiveUserId` in both cases, and deliberately so: an interactive
 * run carries the requester, and a scheduled run already carries its trigger's
 * captured launch-origin user (`trigger-run.ts` sets it from
 * `executionOrigin.userId`), which brings the verifiable identity and the
 * owner-revocation gate with it. So a schedule can read its owner's mailbox —
 * which is what makes "summarise my inbox each morning" work — while writes
 * stay gated separately, and an unattended send still has to be approved.
 */
export const resolveGoogleActingUserId = (
  context: BuiltinToolRuntimeContext,
): string => {
  const userId = resolveEffectiveUserId(context)
  if (!userId) {
    throw new Error(
      'I can only reach your Google account when a person asks me directly, '
        + 'or on a schedule somebody set up under their own account.',
    )
  }
  return userId
}

/**
 * Record that this run consumed the mailbox owner's private material.
 *
 * The obligation sits on the READ, in the same change as the read: an empty
 * basis means unrestricted, so a read path that forgets this publishes a
 * person's inbox to whoever can see the destination. On the owner's own live
 * turn the answer is theirs to share, so it becomes the room's (rule 4,
 * `roomShareOf`); on a run nobody is live in — a schedule reading its owner's
 * mailbox into a shared room — it stays the owner's alone.
 */
export const recordGoogleRead = (
  context: BuiltinToolRuntimeContext,
  ownerUserId: string,
): void => {
  context.consumedSources?.add({ scopeType: 'user', scopeId: ownerUserId })
}

const CAPABILITY_ASK: Record<GoogleCapabilityId, string> = {
  'gmail.read': 'read your email',
  'gmail.compose': 'write drafts and send email as you',
  'gmail.send': 'send email as you',
  'gmail.modify': 'organise your email',
  'calendar.read': 'read your calendar',
  'calendar.freebusy': 'see when you are free',
  'calendar.write': 'manage your calendar events',
  'meet.create': 'create Google Meet links',
  'contacts.read': 'look up your contacts',
  'drive.read': 'find and read your Google Drive files',
  'docs.read': 'read your Google Docs',
  'docs.write': 'create and add to your Google Docs',
  'sheets.read': 'read your Google Sheets',
  'sheets.write': 'add and change rows in your Google Sheets',
  'slides.read': 'read your Google Slides',
}

/**
 * Raise the permission request a missing scope — or a missing Google account
 * — needs, and return the words the model should say. This is what makes it
 * recoverable instead of a refusal the person cannot act on. Where the card
 * lands, and why, is `requestProviderCapability`'s.
 *
 * `connect` is for a person with no usable Google connection: asking them to
 * grant a permission would send them looking for an account that does not
 * exist. Both remedies open Personal → Google (`/settings/google`), which
 * offers the first connection when there is no account and the account list
 * otherwise.
 */
export const requestGoogleCapability = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  ownerUserId: string,
  remedy: GoogleScopeRequestRemedy,
): Promise<string> => {
  recordGoogleRead(context, ownerUserId)
  return requestProviderCapability(context, {
    ask: CAPABILITY_ASK[capabilityId],
    card: { kind: 'google_scope_request', capabilityId, remedy },
    ownerUserId,
    providerName: 'Google',
    remedy,
    settingsLink: GOOGLE_SETTINGS_LINK,
  })
}

/**
 * The owner's Google credential for exactly one capability, through the one
 * coordinator chokepoint: every scope that capability names must have been
 * granted at Google and the capability must not be blocked here, or the call
 * stops with the in-chat request to connect or grant before any provider
 * request is made.
 */
export const loadGoogleCredential = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  userId: string,
  connectionId?: string,
) => {
  try {
    return await loadUserGoogleCommsCredential(context.prisma, {
      gmailAgentId: context.agentId,
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      userId,
      ...(connectionId ? { connectionId } : {}),
      requiredScopes: getGoogleCapability(capabilityId).scopes,
      capabilityId,
      encryptionSecret: resolveWorkerAtRestKeyRing(),
    })
  } catch (error) {
    return explainGoogleFailure(context, capabilityId, userId, error)
  }
}

/**
 * Turn a credential or draft failure into words a person can act on, raising
 * the in-chat card when the remedy is connecting an account or granting a
 * permission.
 */
export const explainGoogleFailure = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  ownerUserId: string,
  error: unknown,
): Promise<never> => {
  const code = error instanceof GmailDraftError
    || error instanceof CommsCredentialCoordinatorError
    ? error.code
    : undefined
  // No usable connection: none at all, or one whose credential row is gone.
  // The read tools meet the coordinator's own codes; the draft service maps
  // both to GOOGLE_NOT_CONNECTED before they get here.
  if (
    code === 'CONNECTION_NOT_FOUND'
    || code === 'CREDENTIAL_MISSING'
    || code === 'GOOGLE_NOT_CONNECTED'
  ) {
    throw new Error(await requestGoogleCapability(context, capabilityId, ownerUserId, 'connect'))
  }
  if (code === 'SCOPE_MISSING') {
    throw new Error(await requestGoogleCapability(context, capabilityId, ownerUserId, 'grant'))
  }
  // Nothing to connect or grant: the installation's Google sign-in is not
  // approved for this permission, so no card would lead anywhere.
  if (code === 'CAPABILITY_NOT_APPROVED') {
    throw new Error(
      `I cannot ${CAPABILITY_ASK[capabilityId]} yet: the operator of this Nessie installation has to `
        + 'enable that Google permission first. There is nothing for you to connect or grant until they do.',
    )
  }
  if (code === 'MAILBOX_AGENT_NOT_ALLOWED') {
    throw new Error('To let me use your Gmail, open the mailbox settings in Clients → Inbox → Accounts and allow me under Agents with access.')
  }
  if (code === 'CAPABILITY_BLOCKED') {
    throw new Error(
      `You have switched off "${CAPABILITY_ASK[capabilityId]}" for this account. `
        + `Turn it back on in ${GOOGLE_SETTINGS_LINK} and ask me again.`,
    )
  }
  if (code === 'NEEDS_REAUTHORIZATION') {
    throw new Error(
      `Your Google connection needs reauthorizing. Open ${GOOGLE_SETTINGS_LINK} `
        + 'and reconnect, then ask me again.',
    )
  }
  if (code === 'AMBIGUOUS_ACCOUNT') {
    throw new Error(
      'You have more than one Google account connected. Tell me which address '
        + `to use, or disconnect the one you do not want in ${GOOGLE_SETTINGS_LINK}.`,
    )
  }
  if (code === 'DRAFT_CHANGED') {
    throw new Error(
      'That draft changed since it was approved, so I did not send it. Ask me '
        + 'to send it again and the person will be asked to confirm the new text.',
    )
  }
  if (code === 'INVALID_MESSAGE') {
    throw new Error('That email has invalid recipients or headers. Please correct it and try again.')
  }
  if (code === 'DRAFT_NOT_SENDABLE') {
    throw new Error('That draft has already been sent or is being sent.')
  }
  if (code === 'DRAFT_NOT_FOUND') {
    throw new Error('I cannot find that draft.')
  }
  throw new Error('Google request failed.')
}
