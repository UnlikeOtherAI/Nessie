import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatRelativeTime } from '../../../i18n/formatters'

/** Dates in the reader's language: a calendar date for a version, a short relative time for a change. */
export const useStoreDates = (): { date: (value: string) => string; relative: (value: string) => string } => {
  const { i18n } = useTranslation('agentStore')
  const locale = i18n.language
  return useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' })
    return {
      date: (value: string): string => {
        const timestamp = Date.parse(value)
        return Number.isFinite(timestamp) ? formatter.format(new Date(timestamp)) : ''
      },
      relative: (value: string): string => formatRelativeTime(value, locale),
    }
  }, [locale])
}
