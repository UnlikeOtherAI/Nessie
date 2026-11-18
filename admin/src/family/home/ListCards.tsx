import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { AddItemField } from '../lists/AddItemField'
import { ItemRow, type DayFormats } from '../lists/ItemRow'
import type { FamilyList, ListItem } from '../lists/list-model'
import { useFamilyLists } from '../lists/useFamilyLists'
import { useFamilyPeople } from '../lists/useFamilyPeople'
import { useListItems } from '../lists/useListItems'
import { HomeCard, HomeCardLink } from './HomeCard'
import { LIST_PREVIEW_LIMIT, itemsInPlace, toDoPicks } from './home-model'
import '../lists/family-lists.css'

type Kind = 'shopping' | 'toDo'

/**
 * One list's first items, through the Lists section's own read and writers
 * (`useListItems`) and its own row and add field. A tick lands on the list at
 * once and the item stays where it was, ticked, until Home opens again.
 */
const ListPreview = ({ kind, list, now, projectId }: {
  kind: Kind
  list: FamilyList
  now: Date
  projectId: string
}) => {
  const { t, i18n } = useTranslation('family-home')
  const { me, token } = useAuthSession()
  const openRoute = useOpenRoute()
  const items = useListItems(projectId, list)
  const people = useFamilyPeople()
  const [tickedHere, setTickedHere] = useState<ReadonlySet<string>>(() => new Set())
  const formats = useMemo<DayFormats>(() => ({
    date: new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' }),
    time: new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }),
  }), [i18n.language])
  const drawn = itemsInPlace(items.open, items.ticked, tickedHere)
  const rows = kind === 'shopping'
    ? drawn.slice(0, LIST_PREVIEW_LIMIT)
    : toDoPicks(drawn, me?.user.id ?? '', now)
  const toggle = (item: ListItem) => {
    if (item.state === 'open') setTickedHere((current) => new Set(current).add(item.task.id))
    items.toggle(item)
  }

  return (
    <HomeCard
      action={kind === 'shopping'
        ? <HomeCardLink label={t('lists.open')} testId="fhome-shopping-open" to={`/family/lists/${encodeURIComponent(list.board.id)}`} />
        : <HomeCardLink label={t('lists.all')} testId="fhome-todo-all" to="/family/lists" />}
      className="fhome-list"
      failed={items.isError}
      loading={items.isPending}
      onRetry={() => void items.refetch()}
      testId={kind === 'shopping' ? 'fhome-shopping' : 'fhome-todo'}
      title={kind === 'shopping' ? t('lists.shopping') : t('lists.toDo')}
    >
      {rows.length === 0 ? (
        <p className="fhome-quiet" data-testid={`fhome-${kind}-empty`}>
          {kind === 'shopping' ? t('lists.shoppingEmpty') : t('lists.toDoEmpty')}
        </p>
      ) : (
        <ul aria-label={kind === 'shopping' ? t('lists.shopping') : t('lists.toDo')} className="flist-items fhome-list-items">
          {rows.map((item) => (
            <ItemRow
              formats={formats}
              item={item}
              key={item.task.id}
              now={now}
              onOpen={() => void openRoute(`/family/lists/${encodeURIComponent(list.board.id)}`)}
              onToggle={() => toggle(item)}
              person={item.task.assigneeUserId ? people.byId.get(item.task.assigneeUserId) : undefined}
              token={token}
            />
          ))}
        </ul>
      )}
      {kind === 'shopping' ? <AddItemField onAdd={items.add} placeholder={t('lists.add')} /> : null}
      {items.refusal ? (
        <p className="flist-line" data-tone="refused" role="alert">
          {items.refusal.kind === 'add' ? t('lists.refused.add', { title: items.refusal.title })
            : items.refusal.kind === 'tick' ? t('lists.refused.tick', { title: items.refusal.title })
              : t('lists.refused.untick', { title: items.refusal.title })}
        </p>
      ) : null}
    </HomeCard>
  )
}

/**
 * Shopping or To do on Home, found as the Lists section finds them
 * (`useFamilyLists`, never by name). A family without the list has no card.
 */
export const HomeListCard = ({ kind, now }: { kind: Kind; now: Date }) => {
  const { t } = useTranslation('family-home')
  const lists = useFamilyLists()
  const list = lists.lists.find((candidate) => candidate.kind === kind)
  const testId = kind === 'shopping' ? 'fhome-shopping' : 'fhome-todo'
  const title = kind === 'shopping' ? t('lists.shopping') : t('lists.toDo')
  if (lists.isError || lists.isPending) {
    return (
      <HomeCard failed={lists.isError} loading={lists.isPending} onRetry={lists.refetch} testId={testId}
        title={title} />
    )
  }
  if (!list || !lists.projectId) return null
  return <ListPreview kind={kind} list={list} now={now} projectId={lists.projectId} />
}
