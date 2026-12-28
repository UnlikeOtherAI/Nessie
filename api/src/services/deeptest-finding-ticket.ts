import type { DeepTestFindingRow } from '@nessie/runtime'
import type { DeepTestFindingGroup, DeepTestFindingSummary } from '@nessie/schemas'

import { findingPlaces, findingTitle, mapSeverity } from './deeptest-mapper.js'

export const TICKET_PRIORITY = { critical: 'urgent', high: 'high', medium: 'medium', low: 'low' } as const

/** A finding's own page: the one place that shows its evidence in full. */
export const findingPath = (project: { id: string; isSecurityProject: boolean }, findingId: string): string =>
  project.isSecurityProject
    ? `/projects/security/${project.id}/findings/${encodeURIComponent(findingId)}`
    : `/projects/${project.id}/architecture/findings/${encodeURIComponent(findingId)}`

/** Places a ticket lists. A finding about a whole workflow can quote dozens; the rest are on its page. */
const PLACES = 10

/** What somebody fixing it needs without opening the review: the problem, why it matters, what to do, where. */
export const findingTicketText = (
  project: { id: string; isSecurityProject: boolean },
  finding: DeepTestFindingRow,
): { detail: string; title: string } => {
  const places = findingPlaces(finding)
  const more = places.length - PLACES
  const listed = [
    ...places.slice(0, PLACES).map((place) => `- \`${place}\``),
    ...(more > 0 ? [`- and ${more} more in the finding`] : []),
  ]
  const section = (heading: string, text: string | null | undefined) =>
    text?.trim() ? `**${heading}**\n\n${text.trim()}` : null
  return {
    title: findingTitle(finding),
    detail: [
      finding.statement?.trim(),
      section('Why it matters', finding.impact),
      section('What to do', finding.recommendation),
      places.length > 0 ? `**Where**\n\n${listed.join('\n')}` : null,
      `[Open the finding](${findingPath(project, finding.id)})`,
    ].filter(Boolean).join('\n\n'),
  }
}

const TRACK_TITLE = { architecture: 'Architecture review', decepticon: 'Decepticon review', security: 'Security review' }
const SEVERITY_TITLE = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' }

/** An epic's name when the person importing did not bring one in their own language. */
export const epicTitle = (
  finding: Pick<DeepTestFindingSummary, 'area' | 'rule' | 'severity' | 'track'>,
  group: DeepTestFindingGroup,
): string => {
  const review = finding.track ? TRACK_TITLE[finding.track] : 'Code review'
  const part = {
    severity: SEVERITY_TITLE[mapSeverity(finding.severity)],
    rule: finding.rule?.title ?? 'Other rules',
    area: finding.area ?? 'Other files',
    review: null,
  }[group.by]
  return (part ? `${review}: ${part}` : review).slice(0, 200)
}
