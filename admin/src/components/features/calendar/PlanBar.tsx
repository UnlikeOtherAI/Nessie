import { useState } from 'react'
import type { NessieCalendarEvent, ScheduleCheck } from '@nessie/schemas'
import { AlertTriangle, ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { usePublishSchedule } from '../../../facades/team-calendar/schedule'
import { claimError } from '../../../lib/claimed-errors'
import { useToasts } from '../../../providers/ToastProvider'
import { FormError } from '../../shared/FormActions'
import { calendarEventPath } from './calendar-address'
import type { CalendarWords } from './useCalendarWords'

/**
 * The warnings of a plan, a line for each. A line names and opens `eventOf`:
 * the shift it is about, or on that shift's own page the one it clashes with.
 */
export const CheckList = ({ checks, sentence, eventOf, words }: {
  checks: readonly ScheduleCheck[]
  sentence: (check: ScheduleCheck) => string
  eventOf: (check: ScheduleCheck) => NessieCalendarEvent | undefined
  words: CalendarWords
}) => (
  <ul className="cal-checks">
    {checks.map((check, index) => {
      const event = eventOf(check)
      const line = (
        <>
          <AlertTriangle aria-hidden="true" size={13} strokeWidth={2} />
          <span>
            <span className="cal-check-what">{sentence(check)}</span>
            {event ? (
              <span className="cal-row-note">
                {[words.titleOf(event), words.when(new Date(event.start), new Date(event.end), event.allDay)].join(', ')}
              </span>
            ) : null}
          </span>
        </>
      )
      return (
        <li key={`${check.kind}:${check.eventId}:${check.userId ?? check.bookableId ?? index}:${check.otherEventId ?? ''}`}>
          {event ? <Link className="cal-check" to={calendarEventPath(event.id)}>{line}</Link>
            : <span className="cal-check">{line}</span>}
        </li>
      )
    })}
  </ul>
)

/**
 * What stands between this plan and the people on it: drafts nobody has been
 * told about, and what is worth a look first. Nothing to do, nothing shown.
 */
export const PlanBar = ({ drafts, checks, sentence, eventOf, words }: {
  drafts: readonly NessieCalendarEvent[]
  checks: readonly ScheduleCheck[]
  sentence: (check: ScheduleCheck) => string
  eventOf: (id: string) => NessieCalendarEvent | undefined
  words: CalendarWords
}) => {
  const { t } = useTranslation('calendarPlan')
  const { pushToast } = useToasts()
  const publish = usePublishSchedule()
  const [open, setOpen] = useState(false)
  // A clash is one thing to put right, though both of its shifts are marked on the board.
  const listed = checks.filter((check) => !check.repeats)
  if (drafts.length === 0 && listed.length === 0) return null
  const send = () => publish.mutate({ eventIds: drafts.map((event) => event.id) }, {
    onError: claimError,
    onSuccess: ({ published, told }) => pushToast({
      title: t('publish.done', { count: published }), body: t('publish.told', { count: told }),
    }),
  })
  return (
    <div className="cal-planbar">
      <div className="cal-planbar-line">
        {listed.length > 0 ? (
          <button aria-expanded={open} className="cal-planbar-checks" onClick={() => setOpen(!open)} type="button">
            <AlertTriangle aria-hidden="true" size={14} strokeWidth={2} />{t('check.count', { count: listed.length })}
            <ChevronDown aria-hidden="true" data-open={open ? '' : undefined} size={14} strokeWidth={2} />
          </button>
        ) : null}
        {drafts.length > 0 ? (
          <div className="cal-planbar-drafts">
            <p>{t('publish.waiting', { count: drafts.length })}</p>
            <button className="admin-button admin-button-primary" disabled={publish.isPending} onClick={send} type="button">
              {t('publish.publish', { count: drafts.length })}
            </button>
          </div>
        ) : null}
      </div>
      {publish.isError ? <FormError>{formErrorMessage(publish.error, t('problem.failed'))}</FormError> : null}
      {open && listed.length > 0 ? (
        <CheckList checks={listed} eventOf={(check) => eventOf(check.eventId)} sentence={sentence} words={words} />
      ) : null}
    </div>
  )
}
