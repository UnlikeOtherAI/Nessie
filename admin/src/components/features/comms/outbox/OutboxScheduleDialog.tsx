import { useTranslation } from 'react-i18next'
import { MomentDialog } from '../../../shared/MomentDialog'
import { formatMoment, localMorning, localTimeZone } from '../../../../lib/local-datetime'

export const OutboxScheduleDialog = ({ busy, from, initial, name, now, onClose, onSchedule, problem }: {
  busy: boolean; from?: string; initial: string | null; name: string; now: number
  onClose: () => void; onSchedule: (sendAt: string) => void; problem?: string
}) => {
  const { i18n, t } = useTranslation('commsOutbox')
  return <MomentDialog busy={busy} initial={initial ?? localMorning(now, 1)} now={now} onClose={onClose}
    onConfirm={onSchedule} error={problem} words={{
      cancel: t('schedule.cancel'),
      lead: from ? t('schedule.emailLead', { name, from }) : t('schedule.lead', { name }),
      title: t('schedule.title'), confirm: t('schedule.confirm'), when: t('schedule.when'),
      past: t('schedule.past'), help: t('schedule.help', { zone: localTimeZone() }),
    }} describe={iso => t('schedule.summary', { name, when: formatMoment(iso, i18n.language) })} />
}
