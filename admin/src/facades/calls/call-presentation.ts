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
}

export const presentStartCallFailure = (code: string | undefined): StartCallFailure => {
  switch (code) {
    case 'GOOGLE_NOT_CONNECTED':
      return { connection: 'google' }
    case 'MEET_SCOPE_MISSING':
      return { connection: 'google' }
    case 'GOOGLE_REAUTH_REQUIRED':
      return { connection: 'google' }
    case 'MICROSOFT_NOT_CONNECTED':
    case 'TEAMS_SCOPE_MISSING':
    case 'MICROSOFT_REAUTH_REQUIRED':
    case 'MICROSOFT_ACCOUNT_AMBIGUOUS':
      return { connection: 'microsoft' }
    case 'ACTIVE_CALL_EXISTS':
      return { connection: null }
    default:
      return { connection: null }
  }
}

/** Extracts the server's stable start failure code without matching its prose. */
export const startCallFailureCode = (error: unknown): string | undefined =>
  error instanceof ApiClientError ? error.code : undefined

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
