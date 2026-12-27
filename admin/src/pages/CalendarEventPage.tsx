import { useState } from 'react'
import type { NessieEventScope } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { calendarEventPath, calendarPath } from '../components/features/calendar/calendar-address'
import { CalendarProblem } from '../components/features/calendar/CalendarProblem'
import { EventDialog } from '../components/features/calendar/EventDialog'
import { EventFacts } from '../components/features/calendar/EventFacts'
import { formOf, type EventStart } from '../components/features/calendar/event-form'
import { OwnStanding } from '../components/features/calendar/OwnStanding'
import { CheckList } from '../components/features/calendar/PlanBar'
import { useNow } from '../components/features/calendar/useCalendarPlan'
import { checkSentence, useCalendarWords } from '../components/features/calendar/useCalendarWords'
import { TeamCalendarHelpRail } from '../components/features/team-calendar/TeamCalendarHelpRail'
import { TabBar } from '../components/primitives/TabBar'
import { ConfirmMutationDialog } from '../components/shared/ConfirmMutationDialog'
import { FormError } from '../components/shared/FormActions'
import { HelpRailLayout, useHelpRail } from '../components/shared/HelpRail'
import { PageBody } from '../components/shared/PageBody'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { formErrorMessage } from '../facades/forms/form-errors'
import { useCalendarEvent, useChangeCalendarEvent, useRemoveCalendarEvent } from '../facades/team-calendar/schedule'
import { claimError } from '../lib/claimed-errors'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useAuthSession } from '../providers/AuthSessionProvider'

/**
 * One event (`/calendar/events/:id`): everything it says and is linked to,
 * what it asks of the reader, and, for somebody who plans it, changing it.
 */
export const CalendarEventPage = () => {
  const { eventId = '' } = useParams()
  const { t } = useTranslation('calendarPlan')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? null
  const words = useCalendarWords()
  const now = useNow()
  const help = useHelpRail('team-calendar')
  const openRoute = useOpenRoute()
  const query = useCalendarEvent(teamId, eventId)
  const change = useChangeCalendarEvent()
  const remove = useRemoveCalendarEvent()
  const [editing, setEditing] = useState(false)
  const [copy, setCopy] = useState<EventStart | null>(null)
  const [removal, setRemoval] = useState<{ target: string; scope: NessieEventScope } | null>(null)
  const detail = query.data
  const event = detail?.event
  const target = JSON.stringify([teamId, eventId, event?.seriesId])
  // A choice about other dates belongs only to this open confirmation.
  const scope = removal?.target === target && detail?.canChange ? removal.scope : null

  const duplicate = () => {
    if (!detail) return
    const { startDay, startTime, endDay, endTime, repeat, ...known } = formOf(detail)
    void [startDay, startTime, endDay, endTime, repeat]
    setCopy({ ...known, start: new Date(detail.event.start), end: new Date(detail.event.end) })
  }
  // The event is gone, so its page is too: back to the calendar it was on.
  const removed = () => {
    void openRoute(calendarPath({ tab: event?.kind === 'shift' || event?.kind === 'journey' ? 'shifts' : 'mine' }), { replace: true })
  }

  const checks = detail?.checks.filter((check) => !check.repeats) ?? []
  const against = (id: string | undefined) => detail?.against.find((other) => other.id === id)
  const actions: PageHeaderAction[] = !detail?.canChange ? [] : [
    ...(event?.draft && !event.shiftId ? [{ id: 'publish', label: t('publish.publish', { count: 1 }), primary: true, priority: 3, disabled: change.isPending,
      onSelect: () => change.mutate({ eventId, patch: { draft: false } }, { onError: claimError }) }] : []),
    { id: 'edit', label: t('edit.edit'), icon: 'pencil', priority: 2, onSelect: () => setEditing(true) },
    ...(event?.shiftId ? [] : [{ id: 'duplicate', label: t('edit.duplicate'), icon: 'copy' as const, priority: 1, onSelect: duplicate }]),
    { id: 'remove', label: t('edit.remove'), icon: 'trash', priority: 0, tone: 'danger',
      onSelect: () => setRemoval({ target, scope: 'one' }) },
  ]
  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<TeamCalendarHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}>
      <ScreenHeader actions={actions} onBack={() => { void openRoute(calendarPath()) }} title={event?.title ?? t('kind.event')} />
      <PageBody>
        <div className="cal cal-event">
          <CalendarProblem query={query}>
            {detail && event ? (
              <>
                {event.draft ? <p className="cal-draft-note">{t(event.shiftId ? 'draftJourneyNote' : 'draftNote')}</p> : null}
                {change.isError ? <FormError>{formErrorMessage(change.error, t('problem.failed'))}</FormError> : null}
                <OwnStanding detail={detail} now={now} userId={me?.user.id ?? ''} />
                {checks.length > 0 ? (
                  <CheckList checks={checks} eventOf={(check) => against(check.otherEventId)} words={words}
                    sentence={(check) => checkSentence(check, {
                      words, people: detail.people, bookables: detail.bookables, eventOf: against,
                    })} />
                ) : null}
                <EventFacts detail={detail} words={words} />
              </>
            ) : null}
          </CalendarProblem>
        </div>
      </PageBody>
      {editing && detail ? <EventDialog detail={detail} onClose={() => setEditing(false)} /> : null}
      {copy ? (
        <EventDialog onClose={() => setCopy(null)} start={copy}
          onSaved={({ id }) => { void openRoute(calendarEventPath(id)) }} />
      ) : null}
      <ConfirmMutationDialog
        body={event?.seriesId ? (
          <div className="cal-form-scope">
            <p>{t('scope.askRemove')}</p>
            <TabBar<NessieEventScope> ariaLabel={t('scope.askRemove')}
              items={(['one', 'following', 'all'] as const).map((value) => ({
                disabled: remove.isPending, label: t(`scope.${value}`), value,
              }))}
              menuLayer="modal" onChange={(scope) => setRemoval({ target, scope })} role="radiogroup" value={scope ?? 'one'} />
          </div>
        ) : t(event?.draft || event?.kind === 'block' ? 'edit.removeQuiet' : 'edit.removeTold')}
        cancelLabel={t('cancel')} confirmLabel={t('edit.remove')} errorFallback={t('problem.failed')} mutation={remove}
        onClose={() => setRemoval(null)} onSuccess={removed} open={scope !== null}
        title={t('edit.removeAsk', { title: event?.title ?? '' })} variables={scope ? { eventId, scope } : null}
      />
    </HelpRailLayout>
  )
}
