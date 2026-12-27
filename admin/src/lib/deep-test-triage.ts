import { deepTestFindingGroup } from '@nessie/schemas'

import {
  SEVERITIES, type FindingDecision, type FindingSummary, type ReviewPartKind, type Severity,
} from './deep-test-model'

/**
 * Deciding about what a review found: which findings are on screen, how they are put into groups, and
 * what an import of them would make. A review can find hundreds, so a person decides about groups.
 */

/** The lists of a review's findings, one for each decision and one of everything; what still needs one comes first. */
export const FINDING_LISTS = ['new', 'ticket', 'ignored', 'all'] as const
export type FindingList = 'all' | FindingDecision

/** How the list can be put into groups. */
export const LIST_GROUPS = ['none', 'severity', 'rule', 'area'] as const
export type ListGroup = (typeof LIST_GROUPS)[number]

/** How an import can put its tickets into epics. */
export const EPIC_GROUPS = ['severity', 'rule', 'area', 'review', 'none'] as const
export type EpicGroup = (typeof EPIC_GROUPS)[number]

export type FindingGroup = {
  by: Exclude<EpicGroup, 'none'>
  findings: FindingSummary[]
  key: string
  /** One of its findings, which says what the group is called. */
  sample: FindingSummary
}

const rank = (severity: Severity): number => SEVERITIES.indexOf(severity)

/** Worst first; within a severity, one rule's findings stay together. */
export const byUrgency = (left: FindingSummary, right: FindingSummary): number =>
  rank(left.severity) - rank(right.severity)
  || (left.rule?.title ?? '').localeCompare(right.rule?.title ?? '')
  || left.where.localeCompare(right.where)

export type FindingFilter = {
  /** The group the reader opened. */
  group?: { by: Exclude<ListGroup, 'none'>; key: string }
  list: FindingList
  search?: string
  severity?: Severity
  track?: ReviewPartKind
}

const holds = (finding: FindingSummary, search: string): boolean =>
  [finding.title, finding.where, finding.rule?.title ?? '', finding.ticket?.key ?? '']
    .some((text) => text.toLocaleLowerCase().includes(search))

/** The findings one list shows, worst first. */
export const findingsShown = (findings: readonly FindingSummary[], filter: FindingFilter): FindingSummary[] => {
  const search = filter.search?.trim().toLocaleLowerCase() ?? ''
  return findings
    .filter((finding) => (filter.list === 'all' || finding.decision === filter.list)
      && (!filter.severity || finding.severity === filter.severity)
      && (!filter.track || finding.track === filter.track)
      && (!filter.group || deepTestFindingGroup(finding, filter.group.by)?.key === filter.group.key)
      && (!search || holds(finding, search)))
    .sort(byUrgency)
}

/** The groups of these findings: by severity in its own order, otherwise the largest first. */
export const findingGroups = (
  findings: readonly FindingSummary[],
  by: EpicGroup,
): FindingGroup[] => {
  if (by === 'none') return []
  const groups = new Map<string, FindingGroup>()
  for (const finding of findings) {
    const { key } = deepTestFindingGroup(finding, by)!
    const group = groups.get(key)
    if (group) group.findings.push(finding)
    else groups.set(key, { by, findings: [finding], key, sample: finding })
  }
  return [...groups.values()].sort((left, right) => by === 'severity'
    ? rank(left.sample.severity) - rank(right.sample.severity)
    : right.findings.length - left.findings.length || left.key.localeCompare(right.key))
}

/** How many of these there are at each severity, worst first, without the ones there are none of. */
export const severityCounts = (findings: readonly FindingSummary[]): Array<{ count: number; severity: Severity }> =>
  SEVERITIES
    .map((severity) => ({ count: findings.filter((finding) => finding.severity === severity).length, severity }))
    .filter(({ count }) => count > 0)

const selections = new Map<string, ReadonlySet<string>>()

/**
 * What somebody ticked, kept while they open a finding to read it and come back: the list is unmounted
 * in between. It goes with a reload.
 */
export const keptSelection = {
  read: (review: string): ReadonlySet<string> => selections.get(review) ?? new Set(),
  write: (review: string, ids: ReadonlySet<string>): void => {
    if (ids.size) selections.set(review, ids)
    else selections.delete(review)
  },
}
