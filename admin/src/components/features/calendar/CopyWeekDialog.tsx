import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useCopySchedule } from '../../../facades/team-calendar/schedule'
import { claimError } from '../../../lib/claimed-errors'
import { useToasts } from '../../../providers/ToastProvider'
import { Checkbox } from '../../primitives/Checkbox'
import { FormDialog } from '../../shared/FormDialog'
import { addDays, dayKey, startOfWeek } from '../team-calendar/days'
import { planRange, planDays } from './calendar-address'
import type { CalendarWords } from './useCalendarWords'
import './calendar.css'

const WEEKS_AHEAD = 8

/**
 * Copy the week on screen onto weeks ahead, as drafts: the same shifts, people
 * and journeys at the same times of day, told to nobody until published.
 */
export const CopyWeekDialog = ({ day, words, onClose, onCopied }: {
  day: Date
  words: CalendarWords
  onClose: () => void
  onCopied: (first: Date) => void
}) => {
  const { t } = useTranslation('calendarPlan')
  const { pushToast } = useToasts()
  const copy = useCopySchedule()
  const [monday] = useState(() => startOfWeek(day))
  const weeks = Array.from({ length: WEEKS_AHEAD }, (_, index) => addDays(monday, (index + 1) * 7))
  const [chosen, setChosen] = useState<readonly string[]>([dayKey(weeks[0]!)])
  const [completed, setCompleted] = useState<ReadonlyMap<string, number>>(new Map())
  const [unconfirmed, setUnconfirmed] = useState<Date | null>(null)
  const [pending, setPending] = useState(false)
  const range = (from: Date) => t('between', { start: words.short.format(from), end: words.short.format(addDays(from, 6)) })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const onto = weeks.filter((week) => chosen.includes(dayKey(week)) && !completed.has(dayKey(week)))
    if (pending || onto.length === 0) return
    setPending(true)
    setUnconfirmed(null)
    let copied = 0
    // Each destination commits separately. Only unattempted weeks stay
    // selected if a response is lost, as retrying a copy makes more drafts.
    const source = planRange(planDays('week', monday))
    for (const week of onto) {
      const key = dayKey(week)
      try {
        const result = await copy.mutateAsync({ ...source, onto: week.toISOString() })
        copied += result.copied
        setCompleted(current => new Map(current).set(key, result.copied))
      } catch (error) {
        claimError(error)
        setUnconfirmed(week)
        setPending(false)
        return
      } finally {
        setChosen(current => current.filter(entry => entry !== key))
      }
    }
    pushToast({ title: t('copy.done', { count: copied }), body: t('copy.asDrafts') })
    onCopied(onto[0]!)
  }
  return (
    <FormDialog
      cancelLabel={t('cancel')} description={t('copy.about')} onClose={onClose} onSubmit={(event) => void submit(event)} open
      error={unconfirmed ? t('copy.unconfirmed', { week: range(unconfirmed) }) : null}
      pending={pending} submitDisabled={chosen.length === 0} submitLabel={t('copy.copy', { count: chosen.length })}
      title={t('copy.title', { week: range(monday) })}
    >
      <fieldset className="cal-weeks">
        <legend className="cal-sr">{t('copy.onto')}</legend>
        {weeks.map((week) => {
          const key = dayKey(week)
          const count = completed.get(key)
          return <Checkbox checked={chosen.includes(key)} key={key} label={range(week)}
            disabled={pending || count !== undefined}
            {...(count !== undefined ? { description: t('copy.done', { count }) } : {})}
            onChange={(on) => setChosen((current) => (
              on ? [...current, key] : current.filter((entry) => entry !== key)))} />
        })}
      </fieldset>
    </FormDialog>
  )
}
