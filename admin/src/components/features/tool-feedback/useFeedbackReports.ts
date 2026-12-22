import { useLocation, useSearchParams } from 'react-router-dom'
import { SystemToolFeedbackQuerySchema } from '@nessie/schemas'
import type { FeedbackFilters } from './ToolFeedbackView'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'

import { useToolFeedbackList, useToolFeedbackDetail } from '../../../facades/system-tool-feedback/hooks'
import { usePageSizePreference } from '../../../facades/pagination/usePageSizePreference'
import { validPageSize } from '../../../facades/pagination/page-size-preference'

export const TOOL_FEEDBACK_PATH = '/admin/advanced/tool-feedback'

export function useFeedbackReports(reportId?: string) {
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const parsed = SystemToolFeedbackQuerySchema.safeParse(Object.fromEntries(params))
  const [preferredLimit, saveLimit] = usePageSizePreference('system-tool-feedback')
  const query = { ...(parsed.success ? parsed.data : SystemToolFeedbackQuerySchema.parse({})),
    limit: validPageSize(params.get('limit')) ?? preferredLimit }
  const filters: FeedbackFilters = { query: query.query ?? '', tool: query.tool ?? '', status: query.status,
    sort: query.sort, page: query.page, limit: query.limit }
  const search = useDebouncedValue(query.query, 300)
  const tool = useDebouncedValue(query.tool, 300)
  const settled = search === query.query && tool === query.tool
  const requestQuery = { ...query, query: search, tool }
  const list = useToolFeedbackList(requestQuery, !reportId && settled)
  const detail = useToolFeedbackDetail(reportId ?? query.similarTo)
  const change = (next: Partial<FeedbackFilters>) => {
    if (next.limit !== undefined) saveLimit(next.limit)
    setParams((current) => {
      const updated = new URLSearchParams(current)
      for (const [key, value] of Object.entries(next)) {
        if (value === '') updated.delete(key)
        else updated.set(key, String(value))
      }
      if (next.query !== undefined && !query.similarTo) updated.set('sort', next.query ? 'similarity' : 'newest')
      return updated
    }, { replace: true, state: location.state })
  }
  return { filters, change, list, detail, query, location }
}
