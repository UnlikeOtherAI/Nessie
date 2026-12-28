import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { usePageSizePreference } from '../../../facades/pagination/usePageSizePreference'
import {
  REVIEW_TRACKS, SEVERITIES, type FindingSummary, type ReviewPartKind, type Severity,
} from '../../../lib/deep-test-model'
import {
  FINDING_LISTS, findingGroups, findingsShown, keptSelection, LIST_GROUPS, type FindingGroup,
} from '../../../lib/deep-test-triage'
import { useTabParam } from '../../../navigation/useTabParam'

/** The parts of the address that belong to the list of findings, and leave with it. */
export const FINDINGS_PARAMS = ['show', 'severity', 'track', 'by', 'in', 'q'] as const

/**
 * What the list of findings shows and what is ticked in it. Its filters live in the address and its ticks
 * outlast it, so somebody who opens a finding to read it comes back to the list they left. A review's
 * findings are all read at once, so the list filters, groups and pages what it holds.
 */
export const useFindingsView = ({ canDecide, findings, review }: {
  /** Whether the reader may make tickets and put findings aside. */
  canDecide: boolean
  findings: readonly FindingSummary[]
  /** Names the review the ticks belong to. */
  review: string
}) => {
  const [params] = useSearchParams()
  const count = (list: (typeof FINDING_LISTS)[number]) =>
    list === 'all' ? findings.length : findings.filter((finding) => finding.decision === list).length
  const [list, setList, , update] = useTabParam('show', FINDING_LISTS, canDecide && count('new') > 0 ? 'new' : 'all',
    { clears: ['in'] })
  const edit = (name: (typeof FINDINGS_PARAMS)[number], value: string) => {
    setPage(0)
    update((next) => {
      if (value) next.set(name, value)
      else next.delete(name)
      // A group is one of the groups on screen; another way of grouping or filtering has others.
      if (name !== 'in' && name !== 'q') next.delete('in')
    })
  }
  const severity = SEVERITIES.find((value) => value === params.get('severity'))
  const track = REVIEW_TRACKS.find((value) => value === params.get('track'))
  const by = LIST_GROUPS.find((value) => value === params.get('by')) ?? 'none'
  const search = params.get('q') ?? ''
  const openGroup = by === 'none' ? null : params.get('in')

  const filtered = findingsShown(findings, { list, search, severity, track })
  const groups = findingGroups(filtered, by)
  const group = groups.find((item) => item.key === openGroup) ?? null
  const shown = group ? group.findings : filtered
  const grouped = by !== 'none' && !group

  const [pageSize, setPageSize] = usePageSizePreference('deep-test-findings')
  const [wantedPage, setPage] = useState(0)
  const total = grouped ? groups.length : shown.length
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(wantedPage, pageCount - 1)
  const onPage = <T,>(rows: readonly T[]): T[] => rows.slice(page * pageSize, (page + 1) * pageSize)

  const [ticked, setTicked] = useState(() => keptSelection.read(review))
  const keep = (next: ReadonlySet<string>) => {
    keptSelection.write(review, next)
    setTicked(next)
  }
  // A list holds one kind of decision, and only what is on it can be ticked: a finding that has just been
  // given a ticket, or that another list shows, does not count.
  const selectable = canDecide && (list === 'new' || list === 'ignored')
  const selected = selectable ? findings.filter((finding) => finding.decision === list && ticked.has(finding.id)) : []

  return {
    by,
    clear: () => keep(new Set()),
    count,
    group,
    grouped,
    groups: grouped ? onPage(groups) : [],
    list,
    openGroup: (next: FindingGroup | null) => edit('in', next?.key ?? ''),
    page: { count: pageCount, index: page, set: setPage, size: pageSize, total,
      setSize: (size: number) => { setPageSize(size); setPage(0) } },
    rows: grouped ? [] : onPage(shown),
    search,
    selectable,
    selected,
    setBy: (next: string) => edit('by', next === 'none' ? '' : next),
    setList: (next: (typeof FINDING_LISTS)[number]) => { setPage(0); keep(new Set()); setList(next) },
    setSearch: (next: string) => edit('q', next),
    setSeverity: (next: string) => edit('severity', next),
    setTrack: (next: string) => edit('track', next),
    severity: severity as Severity | undefined,
    /** Everything the filters leave, whichever page it is on. */
    shown,
    tick: (rows: readonly FindingSummary[], on: boolean) => {
      const next = new Set(ticked)
      for (const { id } of rows) {
        if (on) next.add(id)
        else next.delete(id)
      }
      keep(next)
    },
    ticked,
    track: track as ReviewPartKind | undefined,
    tracks: REVIEW_TRACKS.filter((kind) => findings.some((finding) => finding.track === kind)),
  }
}

export type FindingsView = ReturnType<typeof useFindingsView>
