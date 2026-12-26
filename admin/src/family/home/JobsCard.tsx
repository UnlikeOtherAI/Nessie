import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FamJobCard, FamNotice, FamProgress } from '@nessie/family-ui'

import { Icon } from '../../components/primitives/icons'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { ItemRow, type DayFormats } from '../lists/ItemRow'
import type { FamilyList, ListItem } from '../lists/list-model'
import { useFamilyLists } from '../lists/useFamilyLists'
import { useListItems } from '../lists/useListItems'
import { HomeCard } from './HomeCard'
import { jobRows, jobsOf } from './home-model'
import '../lists/family-lists.css'

const JobsList = ({ large, limit, list, now, projectId }: {
  /** A young child's jobs: each a card with one large tick. */
  large: boolean
  limit: number
  list: FamilyList
  now: Date
  projectId: string
}) => {
  const { t, i18n } = useTranslation('family-home')
  const { t: listsT } = useTranslation('family-lists')
  const { me } = useAuthSession()
  const openRoute = useOpenRoute()
  const items = useListItems(projectId, list)
  const [tickedHere, setTickedHere] = useState<ReadonlySet<string>>(() => new Set())
  const formats = useMemo<DayFormats>(() => ({
    date: new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' }),
    time: new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }),
  }), [i18n.language])
  const userId = me?.user.id ?? ''
  const jobs = jobsOf(items.open, items.ticked, userId, now)
  const rows = jobRows(items.open, items.ticked, tickedHere, userId, now, limit)
  const listPath = `/family/lists/${encodeURIComponent(list.board.id)}`
  const toggle = (item: ListItem) => {
    if (item.state === 'open') setTickedHere((current) => new Set(current).add(item.task.id))
    items.toggle(item)
  }
  const allDone = jobs.total > 0 && jobs.done === jobs.total

  return (
    <HomeCard
      action={jobs.total > 0
        ? (
          <span className="fam-section-note" data-testid="fhome-jobs-progress">
            {t('jobs.progress', { done: jobs.done, total: jobs.total })}
          </span>
        ) : undefined}
      className="fhome-jobs"
      failed={items.isError}
      loading={items.isPending}
      onRetry={() => void items.refetch()}
      testId="fhome-jobs"
      title={t('jobs.title')}
    >
      {jobs.total === 0 ? <p className="fam-quiet" data-testid="fhome-jobs-empty">{t('jobs.empty')}</p> : null}
      {jobs.total > 0 && !large ? <FamProgress part={jobs.done / jobs.total} /> : null}
      {allDone ? (
        <div data-testid="fhome-jobs-done">
          <FamNotice icon={<Icon name="check" />} tone="good">{t('jobs.allDone')}</FamNotice>
        </div>
      ) : null}
      {rows.length > 0 ? (
        <ul aria-label={t('jobs.title')} className={large ? 'fhome-jobs-large' : 'fam-list'}>
          {rows.map((item) => (large ? (
            <li key={item.task.id}>
              <FamJobCard label={listsT(item.state === 'ticked' ? 'item.untick' : 'item.tick',
                { title: item.task.title ?? listsT('untitled') })}
              on={item.state === 'ticked'} onToggle={() => toggle(item)} title={item.task.title ?? listsT('untitled')} />
            </li>
          ) : (
            <ItemRow formats={formats} item={item} key={item.task.id} now={now} onOpen={() => void openRoute(listPath)}
              onToggle={() => toggle(item)} person={undefined} />
          )))}
        </ul>
      ) : null}
      {items.refusal && items.refusal.kind !== 'add' ? (
        <p className="flist-line" data-tone="refused" role="alert">
          {items.refusal.kind === 'tick' ? t('lists.refused.tick', { title: items.refusal.title })
            : t('lists.refused.untick', { title: items.refusal.title })}
        </p>
      ) : null}
    </HomeCard>
  )
}

/**
 * Your jobs: the To do items given to this person, as large rows to tick, with
 * how many of today's are done. The list is the family's To do, found as the
 * Lists section finds it and written through its own tick. A family without
 * the list has no card.
 */
export const JobsCard = ({ large, limit, now }: { large: boolean; limit: number; now: Date }) => {
  const { t } = useTranslation('family-home')
  const lists = useFamilyLists()
  const list = lists.lists.find((candidate) => candidate.kind === 'toDo')
  if (lists.isError || lists.isPending) {
    return (
      <HomeCard failed={lists.isError} loading={lists.isPending} onRetry={lists.refetch} testId="fhome-jobs"
        title={t('jobs.title')} />
    )
  }
  if (!list || !lists.projectId) return null
  return <JobsList large={large} limit={limit} list={list} now={now} projectId={lists.projectId} />
}
