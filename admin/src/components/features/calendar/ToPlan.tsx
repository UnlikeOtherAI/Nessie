import { useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import type { NessieCalendarEvent } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAnswerCalendarEvent } from '../../../facades/team-calendar/schedule'
import type { TaskRecord } from '../../../facades/tasks/hooks'
import { claimError } from '../../../lib/claimed-errors'
import { FormError } from '../../shared/FormActions'
import { calendarEventPath } from './calendar-address'
import { ticketPath } from './plan-entries'
import type { CalendarWords } from './useCalendarWords'
import type { PlanDragged } from './usePlanDrag'

/** How long time set aside for a ticket starts as. */
export const TICKET_MINUTES = 60
const LATER_SHOWN = 8

const Ticket = ({ ticket, late, words, onPlan }: {
  ticket: TaskRecord; late: boolean; words: CalendarWords; onPlan: (ticket: TaskRecord) => void
}) => {
  const { t } = useTranslation('calendarPlan')
  const title = ticket.title ?? t('untitled')
  const drag = useDraggable({ id: `ticket:${ticket.id}`, data: {
    type: 'ticket', ticket: { id: ticket.id, title, projectId: ticket.projectId }, minutes: TICKET_MINUTES,
  } satisfies PlanDragged })
  const path = ticketPath(ticket)
  return (
    <li className="cal-todo" data-dragging={drag.isDragging ? '' : undefined} data-late={late ? '' : undefined}>
      <span className="cal-todo-grip" ref={drag.setNodeRef} {...drag.listeners}>
        <span className="cal-title">{title}</span>
        {ticket.dueDate ? (
          <span className="cal-row-note">
            {t(late ? 'plan.wasDue' : 'plan.dueOn', { day: words.dueDate(ticket.dueDate) })}</span>
        ) : null}
      </span>
      <span className="cal-todo-actions">
        <button aria-label={t('plan.planTicket', { title })} className="admin-button admin-button-compact"
          onClick={() => onPlan(ticket)} type="button">{t('plan.plan')}</button>
        {path ? <Link className="cal-todo-open" to={path}>{t('open')}</Link> : null}
      </span>
    </li>
  )
}

/** A shift somebody was put on: whether they can, answered here in one press. */
export const AnswerRow = ({ event, words }: { event: NessieCalendarEvent; words: CalendarWords }) => {
  const { t } = useTranslation('calendarPlan')
  const answer = useAnswerCalendarEvent()
  const send = (value: 'accepted' | 'declined') =>
    answer.mutate({ eventId: event.id, answer: { answer: value } }, { onError: claimError })
  return (
    <li className="cal-todo" data-ask="">
      <Link className="cal-todo-grip" to={calendarEventPath(event.id)}>
        <span className="cal-title">{event.title}</span>
        <span className="cal-row-note">{words.when(new Date(event.start), new Date(event.end), event.allDay)}</span>
        {event.place ? <span className="cal-row-note">{event.place.name}</span> : null}
      </Link>
      <span className="cal-todo-actions">
        <button className="admin-button admin-button-compact admin-button-primary" disabled={answer.isPending}
          onClick={() => send('accepted')} type="button">{t('answer.accept')}</button>
        <button className="admin-button admin-button-compact" disabled={answer.isPending}
          onClick={() => send('declined')} type="button">{t('answer.decline')}</button>
      </span>
      {answer.isError ? <FormError>{formErrorMessage(answer.error, t('problem.failed'))}</FormError> : null}
    </li>
  )
}

/**
 * What is waiting for a place in the person's days: shifts to answer, and
 * their open tickets with no time set aside. A ticket is dragged onto an hour,
 * or its button finds the next free one.
 */
export const ToPlan = ({ asks, tickets, words, onPlan }: {
  asks: readonly NessieCalendarEvent[]
  tickets: { late: TaskRecord[]; due: TaskRecord[]; later: TaskRecord[] }
  words: CalendarWords
  onPlan: (ticket: TaskRecord) => void
}) => {
  const { t } = useTranslation('calendarPlan')
  const [all, setAll] = useState(false)
  const groups = (['late', 'due', 'later'] as const).filter((group) => tickets[group].length > 0)
  if (asks.length === 0 && groups.length === 0) {
    return (
      <aside aria-label={t('plan.title')} className="cal-plan">
        <h2 className="cal-plan-title">{t('plan.title')}</h2>
        <p className="cal-empty">{t('plan.nothing')}</p>
      </aside>
    )
  }
  return (
    <aside aria-label={t('plan.title')} className="cal-plan">
      {asks.length > 0 ? (
        <section>
          <h2 className="cal-plan-title">{t('plan.answer')}<span className="cal-count">{asks.length}</span></h2>
          <ul className="cal-todos">{asks.map((event) => <AnswerRow event={event} key={event.id} words={words} />)}</ul>
        </section>
      ) : null}
      {groups.length > 0 ? <h2 className="cal-plan-title">{t('plan.title')}</h2> : null}
      {groups.map((group) => {
        const shown = group === 'later' && !all ? tickets[group].slice(0, LATER_SHOWN) : tickets[group]
        return (
          <section key={group}>
            <h3 className="cal-plan-group">{t(`plan.${group}`)}<span className="cal-count">{tickets[group].length}</span></h3>
            <ul className="cal-todos">
              {shown.map((ticket) => <Ticket key={ticket.id} late={group === 'late'} onPlan={onPlan} ticket={ticket} words={words} />)}
            </ul>
            {shown.length < tickets[group].length ? (
              <button className="cal-plan-all" onClick={() => setAll(true)} type="button">
                {t('plan.all', { count: tickets[group].length })}
              </button>
            ) : null}
          </section>
        )
      })}
    </aside>
  )
}
