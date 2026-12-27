import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Icon } from '../../primitives/icons'
import { TabBar } from '../../primitives/TabBar'
import { EmptyState } from '../../shared/EmptyState'
import { Select } from '../../shared/FormControls'
import { ListToolbar } from '../../shared/ListToolbar'
import { PageFooter } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { SEVERITIES, type FindingSummary } from '../../../lib/deep-test-model'
import { FINDING_LISTS, LIST_GROUPS } from '../../../lib/deep-test-triage'
import { useDeepTestWords } from './deep-test-words'
import { FindingGroupsTable } from './FindingGroupsTable'
import { FindingsTable } from './FindingsTable'
import type { FindingsView } from './useFindingsView'

/** Below this many there is nothing to search, filter or group. */
const FILTERS_FROM = 8

/**
 * What a review found, a list for each decision: what still needs one, what has a ticket and what was put
 * aside. A long review is narrowed by severity and read in groups; the bar under the list acts on what is
 * ticked, or on all of it.
 */
export const FindingsTab = ({ empty, onOpen, view }: {
  /** Shown while the review has found nothing at all. */
  empty: ReactNode
  onOpen: (findingId: string) => void
  view: FindingsView
}) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  if (view.count('all') === 0) return <>{empty}</>
  const withTracks = view.tracks.length > 1
  const lists = FINDING_LISTS.filter((list) => list === 'new' || list === 'all' || list === view.list || view.count(list) > 0)
  const filtering = Boolean(view.search || view.severity || view.track)
  const nothing = filtering || view.list === 'all' ? <EmptyState>{t('triage.noneMatch')}</EmptyState>
    : <EmptyState title={t(`triage.empty.${view.list}.title`)}>{t(`triage.empty.${view.list}.text`)}</EmptyState>
  const onTick = view.selectable ? view.tick : undefined
  return (
    <div className="grid gap-3" data-testid="deep-test-findings">
      <TabBar ariaLabel={t('triage.lists.label')} items={lists.map((list) => ({
        count: view.count(list), label: t(`triage.lists.${list}`), testId: `deep-test-list-${list}`, value: list,
      }))} onChange={view.setList} role="radiogroup" value={view.list} />
      {view.count(view.list) >= FILTERS_FROM || filtering || view.by !== 'none' ? (
        <ListToolbar search={{ label: t('triage.search'), onChange: view.setSearch, value: view.search }}>
          {withTracks ? (
            <Select aria-label={t('reports.track')} onChange={(event) => view.setTrack(event.target.value)} size="compact"
              value={view.track ?? ''}>
              <option value="">{t('reports.allTracks')}</option>
              {view.tracks.map((track) => <option key={track} value={track}>{words.track(track).label}</option>)}
            </Select>
          ) : null}
          <Select aria-label={t('findings.severity')} onChange={(event) => view.setSeverity(event.target.value)}
            size="compact" value={view.severity ?? ''}>
            <option value="">{t('triage.allSeverities')}</option>
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>{words.severity(severity).label}</option>
            ))}
          </Select>
          <Select aria-label={t('triage.groupBy')} data-testid="deep-test-group-by"
            onChange={(event) => view.setBy(event.target.value)} size="compact" value={view.by}>
            {LIST_GROUPS.map((by) => (
              <option key={by} value={by}>{t(`triage.groupedBy.${by}`)}</option>
            ))}
          </Select>
        </ListToolbar>
      ) : null}
      {view.group ? (
        <div className="flex flex-wrap items-center gap-3" data-testid="deep-test-open-group">
          <Button compact onClick={() => view.openGroup(null)}>
            <Icon name="chevronLeft" size="sm" />{t('triage.allGroups')}
          </Button>
          <span className="min-w-0 break-words text-sm font-semibold text-[color:var(--tx)]">
            {words.group(view.group, withTracks)}
          </span>
        </div>
      ) : null}
      {view.grouped ? (
        <FindingGroupsTable empty={nothing} groups={view.groups} onOpen={view.openGroup} onTick={onTick}
          ticked={view.ticked} withTracks={withTracks} />
      ) : (
        <FindingsTable empty={nothing} list={view.list} onOpen={onOpen} onTick={onTick} rows={view.rows}
          shown={view.shown} ticked={view.ticked} withTracks={withTracks} />
      )}
    </div>
  )
}

/** Under the list: what to do with what is ticked, or with everything on it, the tickets' board, and the pages. */
export const FindingsFooter = ({ busy, onCreateTickets, onIgnore, onOpenBoard, view }: {
  busy: boolean
  onCreateTickets: (findings: readonly FindingSummary[]) => void
  onIgnore: (findings: readonly FindingSummary[], ignored: boolean) => void
  /** Where the tickets are worked on. Absent on the example, which has none. */
  onOpenBoard?: () => void
  view: FindingsView
}) => {
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const { list, page, selected, shown } = view
  // With nothing ticked, the one thing offered is a ticket for everything still to decide.
  const acting = selected.length > 0 ? selected : list === 'new' ? shown : []
  const decides = view.selectable && acting.length > 0
  const paged = page.count > 1 || page.size > 25
  // The list of ignored findings has nothing to offer until some are ticked, and says so.
  const hint = view.selectable && selected.length === 0 && shown.length > 0
    ? t(list === 'new' ? 'triage.hint' : 'triage.restoreHint') : null
  const openBoard = list === 'ticket' && view.count('ticket') > 0 ? onOpenBoard : undefined
  if (!decides && !hint && !paged && !openBoard) return null
  return (
    <PageFooter>
      {openBoard ? (
        <div className="flex justify-end border-t border-[color:var(--sep)] py-3">
          <Button data-testid="deep-test-tickets-board" onClick={openBoard}>{t('import.openBoard')}</Button>
        </div>
      ) : null}
      {decides || hint ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--sep)] py-3" data-testid="deep-test-decision-bar"
          role="toolbar">
          <span className="mr-auto grid gap-0.5 text-sm text-[color:var(--tx2)]">
            <span aria-live="polite">
              {selected.length > 0 ? t('triage.selected', { count: selected.length })
                : list === 'new' ? t('triage.undecided', { count: shown.length }) : null}
            </span>
            {hint ? <span className="text-xs text-[color:var(--tx3)]">{hint}</span> : null}
          </span>
          {selected.length > 0 ? (
            <>
              <Button disabled={busy} onClick={view.clear}>{t('triage.clear')}</Button>
              <Button data-testid="deep-test-ignore" disabled={busy} onClick={() => onIgnore(selected, list === 'new')}>
                {t(list === 'new' ? 'triage.ignore' : 'triage.restore')}
              </Button>
            </>
          ) : null}
          {/* Quiet until something is ticked: most people want tickets for some of it, not for all. */}
          {decides ? (
            <Button data-testid="deep-test-create-tickets" disabled={busy} onClick={() => onCreateTickets(acting)}
              variant={selected.length > 0 ? 'primary' : undefined}>
              {t(selected.length > 0 ? 'triage.createSelected' : 'triage.createAll', { count: acting.length })}
            </Button>
          ) : null}
        </div>
      ) : null}
      <PaginationFooter
        canNext={page.index < page.count - 1}
        canPrevious={page.index > 0}
        label={page.total ? common('pagination.rangeOf', {
          end: Math.min((page.index + 1) * page.size, page.total), start: page.index * page.size + 1, total: page.total,
        }) : ''}
        onPageChange={page.set}
        onPageSizeChange={page.setSize}
        page={page.index}
        pageCount={page.count}
        pageSize={page.size}
      />
    </PageFooter>
  )
}
