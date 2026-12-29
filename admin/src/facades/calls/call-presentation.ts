import { ApiClientError } from '@nessie/client-core'
import type { PushQuietHours } from '@nessie/schemas'
import type { CallRecord } from '../../lib/api-client'

export type CallProvider = CallRecord['provider']

export const callProviderLabel = (provider: CallProvider): string => {
  switch (provider) {
    case 'google_meet':
      return 'Google Meet'
    case 'jitsi':
    case 'jitsi_embedded':
      return 'Jitsi'
    case 'microsoft_teams':
      return 'Microsoft Teams'
  }
}

export type StartCallFailure = {
  connection: 'google' | 'microsoft' | null
  settingsLabel?: 'page.title' | 'microsoftPage.manage'
  message: string
}

/** Keep each refusal's explanation and its recovery action together. */
export const presentStartCallFailure = (code: string | undefined): StartCallFailure => {
  switch (code) {
    case 'GOOGLE_NOT_CONNECTED': return { connection: 'google', message: 'googleNotConnected' }
    case 'GOOGLE_ACCOUNT_AMBIGUOUS':
      return { connection: 'google', settingsLabel: 'page.title', message: 'googleAccountAmbiguous' }
    case 'MEET_SCOPE_MISSING': return { connection: 'google', message: 'meetScopeMissing' }
    case 'GOOGLE_REAUTH_REQUIRED': return { connection: 'google', message: 'googleReauthRequired' }
    case 'MICROSOFT_NOT_CONNECTED': return { connection: 'microsoft', message: 'microsoftNotConnected' }
    case 'TEAMS_SCOPE_MISSING': return { connection: 'microsoft', message: 'teamsScopeMissing' }
    case 'TEAMS_LINK_FAILED': return { connection: 'microsoft', message: 'teamsLinkFailed' }
    case 'MICROSOFT_REAUTH_REQUIRED': return { connection: 'microsoft', message: 'microsoftReauthRequired' }
    case 'MICROSOFT_ACCOUNT_AMBIGUOUS':
      return { connection: 'microsoft', settingsLabel: 'microsoftPage.manage', message: 'microsoftAccountAmbiguous' }
    case 'ACTIVE_CALL_EXISTS': return { connection: null, message: 'alreadyRunning' }
    default: return { connection: null, message: 'startFailed' }
  }
}

/** A failed request with no server code still needs the generic failure dialog. */
export const startCallFailureCode = (error: unknown): string =>
  error instanceof ApiClientError && error.code ? error.code : 'CALL_START_FAILED'

export type AcceptResponsePresentation = 'open' | 'missed' | 'retry'

export const mapAcceptResponse = (code: string | undefined): AcceptResponsePresentation => {
  if (code === undefined || code === 'CALL_ALREADY_ACCEPTED') return 'open'
  if (code === 'CALL_NO_LONGER_RINGING') return 'missed'
  return 'retry'
}

/** A transport failure has no code. Only a fulfilled response can mean success by omission. */
export const callResponseFailure = (
  error: unknown, action: 'accept' | 'decline',
): AcceptResponsePresentation | 'retryDecline' => {
  const code = error instanceof ApiClientError ? error.code : undefined
  if (code === 'CALL_NO_LONGER_RINGING' || code === 'CALL_ALREADY_ACCEPTED') return mapAcceptResponse(code)
  return action === 'decline' ? 'retryDecline' : 'retry'
}

const minutesSinceMidnight = (value: string): number => {
  const [hours = 0, minutes = 0] = value.split(':').map(Number)
  return hours * 60 + minutes
}

/** Evaluates the saved quiet-hour window in its own IANA timezone. */
export const isWithinCallQuietHours = (quietHours: PushQuietHours, now: Date): boolean => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    timeZone: quietHours.timezone,
  }).formatToParts(now)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value)
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false

  const current = hour * 60 + minute
  const start = minutesSinceMidnight(quietHours.start)
  const end = minutesSinceMidnight(quietHours.end)
  return start <= end ? current >= start && current < end : current >= start || current < end
}
