import { useTranslation } from 'react-i18next'

import { Dialog } from '../../components/shared/Dialog'
import { userDisplayLabel } from '../../lib/user-display-label'
import { FamilyButton } from '../shell'
import type { EntryPerson } from './CalendarEntry'
import type { WeekEntry } from './week'

/**
 * Something on a person's own connected calendar, opened: what, when, where
 * and whose. It is read here and changed where it lives, so the dialog says
 * whose calendar that is and offers nothing else.
 */
export const EventFactsDialog = ({ entry, formats, onClose, people }: {
  entry: WeekEntry
  formats: { day: Intl.DateTimeFormat; time: Intl.DateTimeFormat }
  onClose: () => void
  people: ReadonlyMap<string, EntryPerson>
}) => {
  const { t } = useTranslation('family-calendar')
  const owner = entry.userId ? people.get(entry.userId) : undefined
  const name = owner ? userDisplayLabel(owner.displayName) : null
  const day = formats.day.format(entry.start)
  const when = entry.allDay ? t('facts.allDay', { day })
    : t('facts.timed', { day, end: formats.time.format(entry.end), start: formats.time.format(entry.start) })
  return (
    <Dialog
      footer={<div className="family-dialog-actions"><FamilyButton onClick={onClose}>{t('entry.close')}</FamilyButton></div>}
      onClose={onClose}
      open
      title={entry.title || t('untitled')}
    >
      <dl className="fcal-facts" data-testid="fcal-facts">
        <dt>{t('facts.when')}</dt>
        <dd>{when}</dd>
        {entry.location ? <><dt>{t('entry.where')}</dt><dd>{entry.location}</dd></> : null}
      </dl>
      <p className="family-muted">{name ? t('facts.lives', { name }) : t('facts.livesElsewhere')}</p>
    </Dialog>
  )
}
