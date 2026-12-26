import { useState, type ReactNode } from 'react'
import type { CalendarBookable, CalendarCrew, CalendarPlace, CalendarSchedule } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { calendarPath } from '../components/features/calendar/calendar-address'
import { CalendarProblem } from '../components/features/calendar/CalendarProblem'
import type { EventStart } from '../components/features/calendar/event-form'
import { PlannedEvents } from '../components/features/calendar/PlannedEvents'
import { BookableFacts, CrewFacts, PlaceFacts } from '../components/features/calendar/ResourceFacts'
import { BookableFields, CrewFields, PlaceFields } from '../components/features/calendar/ResourceFields'
import { useCalendarWords, type CalendarWords } from '../components/features/calendar/useCalendarWords'
import { useResourceDraft } from '../components/features/calendar/useResourceDraft'
import { TeamCalendarHelpRail } from '../components/features/team-calendar/TeamCalendarHelpRail'
import { ConfirmMutationDialog } from '../components/shared/ConfirmMutationDialog'
import { EmptyState } from '../components/shared/EmptyState'
import { HelpRailLayout, useHelpRail } from '../components/shared/HelpRail'
import { PageBody } from '../components/shared/PageBody'
import { SaveStatus } from '../components/shared/SaveStatus'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  useCalendarResource, usePlanningSetup, type CalendarResourceKind, type LinkedThing,
} from '../facades/team-calendar/schedule'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useAuthSession } from '../providers/AuthSessionProvider'

type Frame = {
  kind: CalendarResourceKind
  row: { id: string; name: string } | undefined
  /** The setup read, for what the page says while it is on its way. */
  query: { data?: CalendarSchedule | undefined; isError: boolean; isLoading: boolean; refetch: () => unknown }
  thing: LinkedThing
  start: Partial<EventStart>
  onRename?: ((name: string) => void) | undefined
  children: ReactNode
}

/** The frame a crew, a place and a van share: its name, what it is, what is planned for it, and removing it. */
const ResourceFrame = ({ kind, row, query, thing, start, onRename, children }: Frame) => {
  const { t } = useTranslation('calendarPlan')
  const { t: common } = useTranslation('common')
  const help = useHelpRail('team-calendar')
  const phone = useNavigationLayout() === 'single'
  const openRoute = useOpenRoute()
  const { remove } = useCalendarResource(kind)
  const [removing, setRemoving] = useState(false)
  const back = calendarPath({ tab: 'setup', part: kind })
  const removal = {
    id: 'remove', label: t(`resource.remove.${kind}`), icon: 'trash' as const, onSelect: () => setRemoving(true),
  }
  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<TeamCalendarHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}>
      <ScreenHeader
        // A phone's bar keeps its width for the name.
        actions={!row || !onRename ? [] : phone ? [{
          id: 'actions', kind: 'menu', label: common('header.moreActions'), compact: true, icon: 'ellipsis', priority: 0,
          items: [removal],
        }] : [{ ...removal, priority: 0, tone: 'danger' }]}
        onBack={() => { void openRoute(back) }} title={row?.name ?? t(`resource.one.${kind}`)}
        {...(row && onRename ? { rename: { label: t('resource.rename'), maxLength: 120, onRename } } : {})}
      />
      <PageBody>
        <CalendarProblem query={query}>
          {row ? (
            <div className="cal-resource">
              <div className="cal cal-resource-about">{children}</div>
              <PlannedEvents start={start} thing={thing} />
            </div>
          ) : <EmptyState title={t('resource.gone')}>{t('resource.goneHelp')}</EmptyState>}
        </CalendarProblem>
      </PageBody>
      <ConfirmMutationDialog
        body={t(`resource.removeHelp.${kind}`)} cancelLabel={t('cancel')} confirmLabel={t('remove')}
        errorFallback={t('problem.failed')} mutation={remove} onClose={() => setRemoving(false)}
        onSuccess={() => { void openRoute(back, { replace: true }) }}
        open={removing} title={t('resource.removeAsk', { name: row?.name ?? '' })} variables={row?.id ?? null}
      />
    </HelpRailLayout>
  )
}

const useResource = () => {
  const { resourceId = '' } = useParams()
  const { me } = useAuthSession()
  const query = usePlanningSetup(me?.context.teamId ?? null)
  return { id: resourceId, query, setup: query.data, words: useCalendarWords(), canPlan: query.data?.canPlan ?? false }
}
type Editor<Row> = { row: Row; setup: CalendarSchedule; words: CalendarWords; frame: Omit<Frame, 'children' | 'onRename'> }

const CrewEditor = ({ row, setup, words, frame }: Editor<CalendarCrew>) => {
  const { change } = useCalendarResource('crews')
  const draft = useResourceDraft(row, (patch: Partial<Omit<CalendarCrew, 'id'>>) => change.mutateAsync({ id: row.id, patch }))
  return (
    <ResourceFrame {...frame} onRename={(name) => draft.set({ name })} row={draft.value}>
      <CrewFields flush={draft.flush} set={draft.set} setup={setup} value={draft.value} words={words} />
      <SaveStatus automatic onRetry={draft.retry} state={draft.state} />
    </ResourceFrame>
  )
}
/** One crew (`/calendar/crews/:id`): its people, what it takes, and everywhere it is going. */
export const CalendarCrewPage = () => {
  const { id, query, setup, words, canPlan } = useResource()
  const row = setup?.crews.find((crew) => crew.id === id)
  const frame = {
    kind: 'crews' as const, row, query, thing: { crew: id },
    start: row ? {
      crewId: id, attendees: [...new Set([...row.members, ...(row.leadUserId ? [row.leadUserId] : [])])],
      leadUserId: row.leadUserId ?? '', bookableIds: [...row.bookableIds],
    } : {},
  }
  if (row && setup && canPlan) return <CrewEditor frame={frame} key={id} row={row} setup={setup} words={words} />
  return (
    <ResourceFrame {...frame}>
      {row && setup ? <CrewFacts row={row} setup={setup} words={words} /> : null}
    </ResourceFrame>
  )
}

const PlaceEditor = ({ row, setup, words, frame }: Editor<CalendarPlace>) => {
  const { change } = useCalendarResource('places')
  const draft = useResourceDraft(row, (patch: Partial<Omit<CalendarPlace, 'id'>>) => change.mutateAsync({ id: row.id, patch }))
  return (
    <ResourceFrame {...frame} onRename={(name) => draft.set({ name })} row={draft.value}>
      <PlaceFields flush={draft.flush} set={draft.set} setup={setup} value={draft.value} words={words} />
      <SaveStatus automatic onRetry={draft.retry} state={draft.state} />
    </ResourceFrame>
  )
}
/** One place (`/calendar/places/:id`): where it is, how to get in, and who is there when. */
export const CalendarPlacePage = () => {
  const { id, query, setup, words, canPlan } = useResource()
  const row = setup?.places.find((place) => place.id === id)
  const frame = { kind: 'places' as const, row, query, thing: { place: id }, start: { placeId: id } }
  if (row && setup && canPlan) return <PlaceEditor frame={frame} key={id} row={row} setup={setup} words={words} />
  return (
    <ResourceFrame {...frame}>
      {row && setup ? <PlaceFacts row={row} setup={setup} words={words} /> : null}
    </ResourceFrame>
  )
}

const BookableEditor = ({ row, setup, words, frame }: Editor<CalendarBookable>) => {
  const { change } = useCalendarResource('bookables')
  const draft = useResourceDraft(row, (patch: Partial<Omit<CalendarBookable, 'id'>>) => change.mutateAsync({ id: row.id, patch }))
  return (
    <ResourceFrame {...frame} onRename={(name) => draft.set({ name })} row={draft.value}>
      <BookableFields flush={draft.flush} set={draft.set} setup={setup} value={draft.value} words={words} />
      <SaveStatus automatic onRetry={draft.retry} state={draft.state} />
    </ResourceFrame>
  )
}
/** One vehicle, room or piece of equipment (`/calendar/bookables/:id`): what it is, and who has it when. */
export const CalendarBookablePage = () => {
  const { id, query, setup, words, canPlan } = useResource()
  const row = setup?.bookables.find((bookable) => bookable.id === id)
  const frame = { kind: 'bookables' as const, row, query, thing: { bookable: id }, start: { bookableIds: [id] } }
  if (row && setup && canPlan) return <BookableEditor frame={frame} key={id} row={row} setup={setup} words={words} />
  return (
    <ResourceFrame {...frame}>
      {row && setup ? <BookableFacts row={row} setup={setup} words={words} /> : null}
    </ResourceFrame>
  )
}
