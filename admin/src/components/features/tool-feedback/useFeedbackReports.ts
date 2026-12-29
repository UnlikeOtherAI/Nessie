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
  const input = Object.fromEntries(params)
  const parsed = SystemToolFeedbackQuerySchema.safeParse(input)
  const [preferredLimit, saveLimit] = usePageSizePreference('system-tool-feedback')
  const query = { ...(parsed.success ? parsed.data : SystemToolFeedbackQuerySchema.parse({})),
    limit: validPageSize(params.get('limit')) ?? preferredLimit }
  // The API schema trims its strings. Feeding that value back to a controlled
  // input erases the space between words before the next key arrives.
  const filters: FeedbackFilters = {
    query: parsed.success ? input.query ?? '' : '', tool: parsed.success ? input.tool ?? '' : '', status: query.status,
    sort: query.sort, page: query.page, limit: query.limit }
  const search = useDebouncedValue(query.query, 300)
  const tool = useDebouncedValue(query.tool, 300)
  const settled = search === query.query && tool === query.tool
  const requestQuery = { ...query, query: search, tool }
  const list = useToolFeedbackList(requestQuery, !reportId && settled)
  const detail = useToolFeedbackDetail(reportId ?? query.similarTo)
  // A group needs both a title and the matching reports. Retry just the
  // failed reads, never the previous phrase while the input is settling.
  const listFailed = settled && list.isError
  const titleFailed = Boolean(query.similarTo && detail.isError)
  const listRead = {
    isError: listFailed || titleFailed,
    isLoading: !settled || list.isPending,
    refetch: () => {
      if (listFailed) void list.refetch()
      if (titleFailed) void detail.refetch()
    },
  }
  const change = (next: Partial<FeedbackFilters>) => {
    if (next.limit !== undefined) saveLimit(next.limit)
    setParams((current) => {
      const updated = new URLSearchParams(current)
      for (const [key, value] of Object.entries(next)) {
        if (value === '') updated.delete(key)
        else updated.set(key, String(value))
      }
      if (next.query !== undefined && !query.similarTo) {
        if (!next.query.trim()) updated.set('sort', 'newest')
        else if (!query.query) updated.set('sort', 'similarity')
      }
      return updated
    }, { replace: true, state: location.state })
  }
  return { filters, change, list, listRead, detail, query, location }
}
