import type { TeamInvitationRecord } from '@nessie/schemas'
import type { MemberRosterScope } from '../../../facades/users/member-roster'

const dateLabel = (value: string, locale: string): string => {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? '—' : date.toLocaleDateString(locale)
}

/**
 * Secondary line for a pending invitation row: recipient address, team name
 * (at organisation scope), and expiry phrased in past tense once `expiresAt`
 * has elapsed (`<= now`).
 */
export const invitationSubtitle = (
  invite: TeamInvitationRecord,
  scope: MemberRosterScope,
  locale: string,
  t: (key: string, options?: Record<string, unknown>) => string,
  now: number = Date.now(),
): string => {
  let expiry: string | undefined
  if (invite.expiresAt) {
    const expiresMs = Date.parse(invite.expiresAt)
    const key = Number.isFinite(expiresMs) && expiresMs <= now
      ? 'members.teamSection.expired'
      : 'members.teamSection.expires'
    expiry = t(key, { date: dateLabel(invite.expiresAt, locale) })
  }
  return [
    invite.email,
    scope === 'organization' ? invite.team?.name : undefined,
    expiry,
  ].filter(Boolean).join(' · ')
}
