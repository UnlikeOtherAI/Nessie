import type { TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { FamilyButton } from '../shell'
import { firstName } from './WhoseWeek'

/**
 * When the calendar was last checked, and what it covers. A family acts on
 * what this page says, so it never looks more complete than it is: with
 * nothing connected it says "the family calendar only", and when a check
 * failed or somebody's calendar cannot be read it says so, with the last good
 * time and a way to check again.
 */
export const Freshness = ({ checkedAt, checking, connected, failed, failing, onRetry, timeFormat }: {
  /** When the week on screen was read; 0 before the first read. */
  checkedAt: number
  checking: boolean
  connected: readonly TeamCalendarPerson[]
  /** The last check did not get through; the week shown is the one before it. */
  failed: boolean
  failing: readonly TeamCalendarPerson[]
  onRetry: () => void
  timeFormat: Intl.DateTimeFormat
}) => {
  const { t, i18n } = useTranslation('family-calendar')
  if (!checkedAt) return null
  const time = timeFormat.format(new Date(checkedAt))
  const list = (people: readonly TeamCalendarPerson[]) =>
    new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' }).format(people.map((person) => (
      person.self ? t('freshness.yours') : t('freshness.theirs', { name: firstName(person.displayName) }))))
  const covers = connected.length ? t('freshness.covers', { names: list(connected) }) : t('freshness.familyOnly')
  if (failed || failing.length > 0) {
    return (
      <div className="fcal-fresh" data-state="warning" data-testid="fcal-fresh" role="status">
        <p>
          {failed ? t('freshness.failed', { time }) : `${t('freshness.failing', { names: list(failing) })} ${t('freshness.checked', { time })}`}
        </p>
        <FamilyButton disabled={checking} onClick={onRetry} tone="quiet">{t('freshness.retry')}</FamilyButton>
      </div>
    )
  }
  return (
    <p className="fcal-fresh" data-testid="fcal-fresh">
      {t('freshness.checked', { time })} {covers}
    </p>
  )
}
