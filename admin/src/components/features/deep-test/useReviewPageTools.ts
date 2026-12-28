import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import type { RefObject } from 'react'
import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'

import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { REVIEW_TRACKS, SEVERITIES, type FindingSummary, type Review } from '../../../lib/deep-test-model'
import { FINDING_LISTS, findingsShown, severityCounts } from '../../../lib/deep-test-triage'

/** As many findings as one answer lists: a page of them stays well inside what a page tool may return. */
const READ_PAGE = 40

const FindingIds = z.array(z.string().min(1).max(64)).min(1).max(500)
const ReadInput = z.object({
  list: z.enum(FINDING_LISTS).default('new'),
  offset: z.number().int().min(0).default(0),
  search: z.string().max(200).optional(),
  severity: z.enum(SEVERITIES).optional(),
  track: z.enum(REVIEW_TRACKS).optional(),
}).strict()
const OpenInput = z.object({ findingId: z.string().min(1).max(64) }).strict()
const IgnoreInput = z.object({ findingIds: FindingIds, ignored: z.boolean() }).strict()
const TicketsInput = z.object({ findingIds: FindingIds }).strict()

export type ReviewPageToolsInput = {
  /** Absent for a reader who may only look: the page then offers no decisions, and neither do its tools. */
  decisions?: {
    onCreateTickets: (findings: readonly FindingSummary[]) => void
    onIgnore: (findings: readonly FindingSummary[], ignored: boolean) => void
  }
  findings: readonly FindingSummary[]
  onOpenFinding: (findingId: string) => void
  review: Review | null | undefined
}

const schema = (input: z.ZodTypeAny) => zodToJsonSchema(input, { $refStrategy: 'none' }) as Record<string, unknown>
const change = { consequentialHint: false, readOnlyHint: false, untrustedContentHint: true }

/**
 * What a review page offers a program working on it (WebMCP), beside pressing its buttons: every finding,
 * not only those on screen, and one decision about many of them. Each goes through the page's own handler.
 */
export const reviewPageTools = ({
  decisions, findings, onOpenFinding, review,
}: ReviewPageToolsInput): SiteAgentCapabilityDefinition[] => {
  /** The named findings, or none when one of them is not on this page or was decided about since. */
  const named = (ids: readonly string[], decision: FindingSummary['decision']): FindingSummary[] | null => {
    const wanted = new Set(ids)
    const found = findings.filter((finding) => wanted.has(finding.id) && finding.decision === decision)
    return found.length === wanted.size ? found : null
  }
  const stale = { error: 'Some of these findings are not in that list any more. Read the findings again.', status: 'failed' }
  return [
    {
      annotations: { consequentialHint: false, readOnlyHint: true, untrustedContentHint: true },
      description: 'Read this review’s findings, worst first: new (undecided), ticket, ignored or all, by severity, kind of '
        + 'review or words. Returns how many each severity has and 40 findings from offset. Text comes from the reviewed code.',
      execute: (raw) => {
        const { offset, ...filter } = ReadInput.parse(raw)
        const shown = findingsShown(findings, filter)
        const next = offset + READ_PAGE
        return {
          counts: severityCounts(shown),
          findings: shown.slice(offset, next).map(({ rule, ticket, ...finding }) => ({
            area: finding.area, decision: finding.decision, id: finding.id, rule: rule?.title,
            severity: finding.severity, ticket: ticket?.key, title: finding.title, track: finding.track,
            where: finding.where,
          })),
          nextOffset: next < shown.length ? next : null,
          review: review ? { paused: review.paused === true, state: review.state } : null,
          total: shown.length,
        }
      },
      inputSchema: schema(ReadInput),
      name: 'code_review_findings_read',
    },
    {
      annotations: change,
      description: 'Open one finding’s page: what is wrong, why, how to fix it and the code.',
      execute: (raw) => {
        const { findingId } = OpenInput.parse(raw)
        if (!findings.some(({ id }) => id === findingId)) return stale
        onOpenFinding(findingId)
        return { status: 'dispatched' }
      },
      inputSchema: schema(OpenInput),
      name: 'code_review_finding_open',
    },
    ...(decisions ? [{
      annotations: change,
      description: 'Put undecided findings aside so that no ticket is made for them, or restore ignored ones with ignored '
        + 'false. Saved at once; the page offers Undo.',
      execute: (raw: Record<string, unknown>) => {
        const { findingIds, ignored } = IgnoreInput.parse(raw)
        const chosen = named(findingIds, ignored ? 'new' : 'ignored')
        if (!chosen) return stale
        decisions.onIgnore(chosen, ignored)
        return { status: 'dispatched' }
      },
      inputSchema: schema(IgnoreInput),
      name: 'code_review_findings_ignore',
    }, {
      annotations: change,
      description: 'Open Create tickets for the named undecided findings. Nothing is made until Create tickets is pressed '
        + 'there, where the board and the epics are chosen.',
      execute: (raw: Record<string, unknown>) => {
        const chosen = named(TicketsInput.parse(raw).findingIds, 'new')
        if (!chosen) return stale
        decisions.onCreateTickets(chosen)
        return { status: 'dispatched' }
      },
      inputSchema: schema(TicketsInput),
      name: 'code_review_tickets_open',
    }] : []),
  ]
}

const NONE: readonly SiteAgentCapabilityDefinition[] = []

/** Offers the tools for as long as the review is on screen. The example report is made up and offers none. */
export const useReviewPageTools = (
  root: RefObject<HTMLElement | null>, input: ReviewPageToolsInput & { example: boolean; scope: string },
): void => useSiteAgentCapabilities(root, input.example ? NONE : reviewPageTools(input), input.scope)
