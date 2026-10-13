import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { SystemToolFeedbackQuerySchema, type SystemToolFeedbackList, type SystemToolFeedbackReport } from '@nessie/schemas'
import { ToolFeedbackDetailView, ToolFeedbackView, feedbackWordKeys,
  type FeedbackFilters, type FeedbackWords } from '../../components/features/tool-feedback/ToolFeedbackView'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { usePhoneNavigation } from '../../layouts/admin-shell/PhoneNavigationProvider'

import { systemToolFeedbackKeys } from '../../facades/system-tool-feedback/keys'
import { usePageSizePreference } from '../../facades/pagination/usePageSizePreference'
import { validPageSize } from '../../facades/pagination/page-size-preference'

const PATH = '/admin/advanced/tool-feedback'

/** Installation operations: generic procedure reports, accessible only to actual superusers. */
export const ToolFeedbackPage = () => {
  const { t } = useTranslation('toolFeedback')
  const words = Object.fromEntries(feedbackWordKeys.map((key) => [key, t(key)])) as FeedbackWords
  const permitted = useIsSuperAdmin()
  const api = useApiClient()
  const navigate = useNavigate()
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const { reportId } = useParams<{ reportId: string }>()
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
  const list = useQuery<SystemToolFeedbackList>({
    queryKey: systemToolFeedbackKeys.list(requestQuery), staleTime: 30_000, enabled: permitted && !reportId && settled,
    queryFn: () => api.get(`/api/ops/tool-feedback?${new URLSearchParams(
      Object.entries(requestQuery).filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    )}`),
  })
  const anchorId = reportId ?? query.similarTo
  const detail = useQuery<SystemToolFeedbackReport>({
    queryKey: systemToolFeedbackKeys.detail(anchorId), enabled: permitted && Boolean(anchorId),
    queryFn: () => api.get(`/api/ops/tool-feedback/${encodeURIComponent(anchorId ?? '')}`),
  })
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
  if (reportId) return <ToolFeedbackDetailView words={words} report={permitted ? detail.data : undefined}
    permitted={permitted} loading={detail.isPending} error={detail.isError}
    onBack={() => {
      if (navigation) navigation.performBack()
      else void navigate(`${PATH}${location.search}`)
    }}
    onGroup={() => { void navigate(`${PATH}?similarTo=${encodeURIComponent(reportId)}&sort=similarity`) }} />
  return <ToolFeedbackView words={words} permitted={permitted} filters={filters} onChange={change}
    reports={permitted ? list.data?.reports ?? [] : []} total={permitted ? list.data?.total ?? 0 : 0}
    loading={list.isPending} error={list.isError || Boolean(query.similarTo && detail.isError)}
    semanticAvailable={list.data?.semanticAvailable}
    groupTitle={query.similarTo ? detail.data?.title ?? words.loading : undefined}
    onClearGroup={() => { void navigate(PATH, { replace: true, state: location.state }) }}
    onOpen={(report) => { void navigate(`${PATH}/${encodeURIComponent(report.id)}${location.search}`) }} />
}
