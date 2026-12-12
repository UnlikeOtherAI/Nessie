import { z } from 'zod'
import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/executor-protocol/messaging'
import type { DashboardWidgetProjection } from './dashboards.js'
import { WEB_SEARCH_CARD_MAX_PAGE, WebSearchCardResultSchema } from './web-search-card.js'

const ChartPeriodSchema = z.union([z.string().min(1).max(128), z.number().finite()])
export const InvestigationSelectionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('search'), messageId: z.string().uuid(),
    query: z.string().trim().min(1).max(400), page: z.number().int().min(1).max(WEB_SEARCH_CARD_MAX_PAGE),
    url: WebSearchCardResultSchema.shape.url,
  }).strict(),
  z.object({
    kind: z.literal('chart'), messageId: z.string().uuid(), embedId: z.string().uuid(),
    fetchedAt: z.string().min(1).max(80), period: ChartPeriodSchema, endPeriod: ChartPeriodSchema.optional(),
  }).strict(),
])
export type InvestigationSelection = z.infer<typeof InvestigationSelectionSchema>

export const InvestigationRecordSchema = z.object({
  selection: InvestigationSelectionSchema,
  // A reader-paged result has no durable source row. Preserve only the selected provider result.
  pagedResult: WebSearchCardResultSchema.optional(),
}).strict()
export type InvestigationRecord = z.infer<typeof InvestigationRecordSchema>

export const readInvestigation = (metadata: unknown): InvestigationRecord | null => {
  if (!metadata || typeof metadata !== 'object' || !('investigation' in metadata)
    || !('authorship' in metadata) || metadata.authorship !== PERSON_MESSAGE_AUTHORSHIP) return null
  const parsed = InvestigationRecordSchema.safeParse(metadata.investigation)
  return parsed.success ? parsed.data : null
}

/** Only distinct, displayed periods with plotted values can identify a chart point. */
export const chartPeriods = (projection: DashboardWidgetProjection) => {
  const { definition, dataset } = projection
  if (!dataset || definition?.kind !== 'timeseries' || !['fresh', 'stale'].includes(projection.state)) return []
  const periods = new Map<string | number, { index: number; values: { label: string; value: number }[] } | null>()
  for (const [index, row] of dataset.rows.entries()) {
    const period = row[definition.binding.x]
    if (typeof period !== 'number' && !(typeof period === 'string' && period.length > 0 && period.length <= 128)) continue
    if (periods.has(period)) {
      periods.set(period, null)
      continue
    }
    const values = definition.binding.series.flatMap(({ key, label }) =>
      typeof row[key] === 'number' ? [{ label, value: row[key] }] : [])
    periods.set(period, { index, values })
  }
  return [...periods].flatMap(([period, row]) => row?.values.length ? [{ period, ...row }] : [])
}

/** A question may quote up to seven consecutive plotted periods. Gaps and ambiguous labels end an interval. */
export const chartIntervalOptions = (periods: ReturnType<typeof chartPeriods>, start: string | number) => {
  const startIndex = periods.findIndex(row => row.period === start)
  if (startIndex < 0) return []
  const candidates = periods.slice(startIndex, startIndex + 7)
  const gap = candidates.findIndex((row, offset) => row.index !== candidates[0]!.index + offset)
  return gap < 0 ? candidates : candidates.slice(0, gap)
}

export const selectedChartInterval = (projection: DashboardWidgetProjection, selection: Extract<InvestigationSelection, { kind: 'chart' }>) => {
  if (!projection.definition || projection.dataset?.fetchedAt !== selection.fetchedAt) return null
  const periods = chartIntervalOptions(chartPeriods(projection), selection.period)
  const end = periods.findIndex(row => row.period === (selection.endPeriod ?? selection.period))
  if (end < 0) return null
  return {
    title: projection.definition.presentation.title,
    widgetId: projection.widgetId,
    periods: periods.slice(0, end + 1).map(({ period, values }) => ({ period, values })),
  }
}

export const chartIntervalLabel = (selection: Extract<InvestigationSelection, { kind: 'chart' }>) =>
  selection.endPeriod === undefined ? String(selection.period) : selection.period + ' – ' + selection.endPeriod

/**
 * Reads embed ids off a message's server-populated metadata.
 *
 * Only the server writes this key. A client cannot submit embed metadata, so a
 * message cannot claim to carry a widget it was never given.
 */
export const readMessageEmbedIds = (
  metadata: unknown,
): string[] => {
  const raw = metadata && typeof metadata === 'object' && 'dashboardEmbeds' in metadata ? metadata.dashboardEmbeds : null
  if (!Array.isArray(raw)) return []
  return raw
    .map((entry) =>
      entry && typeof entry === 'object' && typeof (entry as { embedId?: unknown }).embedId === 'string'
        ? (entry as { embedId: string }).embedId
        : null,
    )
    .filter((value): value is string => value !== null)
}
