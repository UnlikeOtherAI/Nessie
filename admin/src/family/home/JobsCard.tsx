import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { ItemRow, type DayFormats } from '../lists/ItemRow'
import type { FamilyList, ListItem } from '../lists/list-model'
import { useFamilyLists } from '../lists/useFamilyLists'
import { useListItems } from '../lists/useListItems'
import { familyAsset } from '../shell'
import { HomeCard } from './HomeCard'
import { jobRows, jobsOf, type Jobs } from './home-model'
import '../lists/family-lists.css'

/** "2 of 5" as a ring that fills, with the count said in words beside it. */
export const JobsRing = ({ jobs, label }: { jobs: Jobs; label: string }) => {
  const share = jobs.total === 0 ? 0 : jobs.done / jobs.total
  return (
    <span className="fhome-jobs-progress" data-testid="fhome-jobs-progress">
      <svg aria-hidden="true" className="fhome-jobs-ring" viewBox="0 0 36 36">
        <circle className="fhome-jobs-ring-track" cx="18" cy="18" fill="none" r="15" strokeWidth="5" />
        <circle className="fhome-jobs-ring-done" cx="18" cy="18" fill="none" pathLength={100} r="15"
          strokeDasharray={`${Math.round(share * 100)} 100`} strokeLinecap="round" strokeWidth="5"
          transform="rotate(-90 18 18)" />
      </svg>
      <span>{label}</span>
    </span>
  )
}

const JobsList = ({ limit, list, now, projectId }: {
  limit: number
  list: FamilyList
  now: Date
  projectId: string
}) => {
  const { t, i18n } = useTranslation('family-home')
  const { me, token } = useAuthSession()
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
        ? <JobsRing jobs={jobs} label={t('jobs.progress', { done: jobs.done, total: jobs.total })} /> : undefined}
      className="fhome-jobs"
      failed={items.isError}
      loading={items.isPending}
      onRetry={() => void items.refetch()}
      testId="fhome-jobs"
      title={t('jobs.title')}
    >
      {jobs.total === 0 ? <p className="fhome-quiet" data-testid="fhome-jobs-empty">{t('jobs.empty')}</p> : null}
      {allDone ? (
        <p className="fhome-jobs-done" data-testid="fhome-jobs-done">
          <img alt="" height={56} src={familyAsset('logo/mark.webp')} width={56} />
          <span>{t('jobs.allDone')}</span>
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul aria-label={t('jobs.title')} className="flist-items fhome-list-items">
          {rows.map((item) => (
            <ItemRow formats={formats} item={item} key={item.task.id} now={now} onOpen={() => void openRoute(listPath)}
              onToggle={() => toggle(item)} person={undefined} token={token} />
          ))}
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
export const JobsCard = ({ limit, now }: { limit: number; now: Date }) => {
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
  return <JobsList limit={limit} list={list} now={now} projectId={lists.projectId} />
}
