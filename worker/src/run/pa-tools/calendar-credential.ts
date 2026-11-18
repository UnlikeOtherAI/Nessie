import { getGoogleCapability } from '@nessie/schemas/google-capabilities'
import {
  CommsCredentialCoordinatorError,
  loadUserCalendarCredential,
  loadUserGoogleCommsCredential,
  MicrosoftCalendarConnectionError,
  noteCalendarFailure,
  type CalendarCapabilityId,
  type CalendarProvider,
} from '@nessie/team-admin'
import type { ConnectorConnectionContext } from '@nessie/comms-connect'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { clientsServiceCalendarFor } from '../execute/clients-service-setup.js'
import { explainGoogleFailure } from './google-access.js'
import { resolveRunTeamId } from './access.js'

export type ToolCalendarCredential = ConnectorConnectionContext & {
  provider: CalendarProvider
  serviceCalendar: Awaited<ReturnType<typeof clientsServiceCalendarFor>>
}

/**
 * The calendar a calendar tool acts on: the person's one connected calendar,
 * Google or Microsoft (`loadUserCalendarCredential`), or a confined Clients
 * service's own Google calendar. A Microsoft refusal is said in Microsoft's
 * words; every other refusal keeps Google's in-chat connect and grant cards.
 */
export const calendarCredentialFor = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: CalendarCapabilityId,
  userId: string,
): Promise<ToolCalendarCredential> => {
  const serviceCalendar = await clientsServiceCalendarFor(context)
  const scope = {
    organizationId: context.channel.organizationId,
    teamId: resolveRunTeamId(context),
    userId,
    encryptionSecret: resolveWorkerAtRestKeyRing(),
  }
  try {
    if (serviceCalendar) {
      const credential = await loadUserGoogleCommsCredential(context.prisma, {
        ...scope,
        requiredScopes: getGoogleCapability(capabilityId).scopes,
        capabilityId,
        connectionId: serviceCalendar.accountId,
      })
      return { ...credential, provider: 'google', serviceCalendar }
    }
    return { ...(await loadUserCalendarCredential(context.prisma, { ...scope, capabilityId })), serviceCalendar: null }
  } catch (error) {
    // A confined service cannot ask to connect another account or grant itself more scopes.
    if (serviceCalendar) throw error
    if (error instanceof MicrosoftCalendarConnectionError) {
      throw new Error(error.code === 'NEEDS_REAUTHORIZATION'
        ? 'Your Microsoft calendar needs signing in again. Reconnect it under Settings › '
          + 'Connected accounts › Email (/settings/accounts?tab=mail), then ask me again.'
        : error.code === 'CAPABILITY_BLOCKED'
          ? `You switched off ${capabilityId === 'calendar.write' ? 'calendar changes' : 'the calendar'} for your `
            + 'Microsoft account in Nessie. Unblock it under the account\'s Permissions '
            + `(/settings/accounts/comms:${error.connectionId}), then ask me again.`
        : capabilityId === 'calendar.write'
          ? 'I cannot change events in your Microsoft calendar yet. Under Settings › Connected accounts › '
            + 'Email (/settings/accounts?tab=mail), allow its calendar and its changes, then ask me again.'
          : 'Your Microsoft account is connected without its calendar. Press "Allow calendar" under '
            + 'Settings › Connected accounts › Email (/settings/accounts?tab=mail), then ask me again.')
    }
    if (error instanceof CommsCredentialCoordinatorError && error.code === 'AMBIGUOUS_ACCOUNT') {
      throw new Error('You have more than one calendar connected. Tell me which account to use, '
        + 'or disconnect the one you do not want at /settings/accounts.')
    }
    return explainGoogleFailure(context, capabilityId, userId, error)
  }
}

/**
 * One provider call on the tool's calendar. A refusal that names a remedy (the
 * account needs signing in again, or no longer lets Nessie read its calendar)
 * changes the account's health and tells its owner once
 * (docs/standards/capability-health-alerts.md); the tool still answers with
 * the provider's own failure. Recording it is never allowed to replace that
 * answer, so a failure to record is dropped.
 */
export const onCalendar = async <T>(
  context: BuiltinToolRuntimeContext,
  credential: Pick<ToolCalendarCredential, 'id'>,
  call: () => Promise<T>,
): Promise<T> => {
  try {
    return await call()
  } catch (error) {
    await noteCalendarFailure(context.prisma, credential.id, error).catch(() => undefined)
    throw error
  }
}
