import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTelephoneUsage } from '../../../facades/voice/telephone-calls'
import { useFullTeamRoster } from '../../../facades/users/team-members'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

export const connectedTime = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`
}

export function useCallUsage() {
  const { t, i18n } = useTranslation('sms')
  const { me } = useAuthSession()
  const [month, setMonth] = useState(() => {
    const today = new Date()
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
  })
  const usage = useTelephoneUsage(month, Boolean(me?.context.teamId))
  const roster = useFullTeamRoster(me?.context.teamId ?? null, 'all', Boolean(usage.data?.people.length))
  const people = new Map(roster.data?.map(person => [person.uoaSub, person.displayName ?? person.uoaSub]) ?? [])
  const format = new Intl.NumberFormat(i18n.resolvedLanguage || 'en-GB')
  return { t, i18n, month, setMonth, usage, people, format }
}
