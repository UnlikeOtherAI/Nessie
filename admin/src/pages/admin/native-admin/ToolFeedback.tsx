import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { SystemToolFeedbackReport } from '@nessie/schemas'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { TOOL_FEEDBACK_PATH as path, useFeedbackReports } from '../../../components/features/tool-feedback/useFeedbackReports'
import { AdminContent, useAdminList } from './AdminContent'

export default function ToolFeedback({ publish }: AdminPublisher) {
  const { t, i18n } = useTranslation('toolFeedback')
  const { t: agents } = useTranslation('agents')
  const open = useOpenRoute()
  const { state, footer } = useAdminList()
  const { pathname } = useLocation()
  const reportId = pathname === path ? undefined : pathname.split('/').at(-1)
  const { filters, change, query, location, list, detail } = useFeedbackReports(reportId)
  const { tool, status, sort, page, limit } = filters
  const group = query.similarTo
  const summarise = (row: SystemToolFeedbackReport) => [row.tools.join(', '), t(row.embeddingStatus)].join(' · ')
  const items: AdminItem[] = []
  if (reportId) {
    const pending = state(detail, t('loadError'))
    const row = detail.data
    if (pending) items.push(...pending)
    else if (!row || row.id !== reportId || detail.isPlaceholderData) {
      items.push({ id: 'missing', kind: 'empty', label: t('loadError') })
    } else {
      items.push({ id: 'title', kind: 'row', label: row.title, detail: summarise(row) })
      if (row.embeddingStatus === 'indexed') items.push({ id: 'group', kind: 'button', label: t('showGroup'),
        primary: true, run: () => void open(path + '?similarTo=' + encodeURIComponent(row.id) + '&sort=similarity') })
      for (const id of ['expected', 'discovered', 'effort', 'suggestedFix'] as const) {
        const detail = row[id]
        if (detail) items.push({ id, kind: 'row', label: t(id), detail })
      }
      items.push({ id: 'provenance', kind: 'row', label: t('provenance'), detail: t('provenanceExplanation') })
      for (const id of ['teamId', 'userId', 'agentId', 'runId', 'voiceSessionId', 'organizationId'] as const) {
        if (id === 'voiceSessionId' && !row[id]) continue
        items.push({ id, kind: 'row', label: t(id),
          detail: row[id] ?? t(id === 'userId' ? 'noRequester' : id === 'teamId' ? 'noTeam' : 'notApplicable') })
      }
    }
    return <AdminContent title={t('report')} publish={publish} items={items} />
  }

  items.push({ id: 'description', kind: 'row', label: t('description') })
  if (group) {
    items.push({ id: 'group', kind: 'row', label: t('groupOf'), detail: detail.data?.title ?? t('loading') },
      { id: 'explanation', kind: 'row', label: t('groupExplanation') },
      { id: 'clear', kind: 'button', label: t('allReports'),
        run: () => void open(path, { replace: true, state: location.state }) })
  }
  const sorts = ['newest', 'oldest', ...(filters.query || group ? ['similarity'] : [])]
  items.push(
    { kind: 'field', id: 'query', label: t(group ? 'searchText' : 'search'), placeholder: t('searchPlaceholder'),
      form: 'search', value: filters.query, limit: 500 },
    { kind: 'field', id: 'tool', label: t('tool'), placeholder: t('toolPlaceholder'), form: 'search', value: tool, limit: 100 },
    { kind: 'submit', id: 'apply', label: agents('mailbox.searchButton'), form: 'search',
      run: values => change({ query: values.query?.trim() ?? '', tool: values.tool?.trim() ?? '', page: 1 }) },
    { kind: 'select', id: 'status', label: t('indexing'), selected: status, choices:
      ['all', 'indexed', 'pending', 'failed'].map(id => ({ id, label: t(id), run: () => change({ status: id, page: 1 }) })) },
    { kind: 'select', id: 'sort', label: t('sort'), selected: sort,
      choices: sorts.map(id => ({ id, label: t(id), run: () => change({ sort: id, page: 1 }) })) },
  )
  if ((filters.query || group || sort === 'similarity') && list.data?.semanticAvailable === false) {
    items.push({ id: 'semantic', kind: 'notice', label: t('semanticUnavailable') })
  }
  items.push({ id: 'help', kind: 'row', label: t('indexingExplanation') })
  const pending = (group ? state(detail, t('loadError')) : null) ?? state(list, t('loadError'))
  if (pending) items.push(...pending)
  else if (list.data && !list.isPlaceholderData) {
    const { reports, total } = list.data
    if (!reports.length) items.push({ id: 'empty', kind: 'empty',
      label: t(filters.query || tool || status !== 'all' || group ? 'emptyFiltered' : 'empty') })
    for (const row of reports) {
      const date = new Date(row.createdAt).toLocaleDateString(i18n.language)
      const match = row.similarity === null ? undefined : t('match') + ' ' + row.similarity.toFixed(2)
      items.push({ id: row.id, kind: 'row', label: row.title,
        detail: [summarise(row), date, match].filter(Boolean).join(' · '),
        run: () => void open(path + '/' + encodeURIComponent(row.id) + location.search) })
    }
    items.push(...footer({
      canNext: page * limit < total, canPrevious: page > 1,
      label: `${total === 0 ? 0 : (page - 1) * limit + 1}–${Math.min(total, page * limit)} / ${total}`,
      page: page - 1, pageCount: Math.max(1, Math.ceil(total / limit)), pageSize: limit,
      onPageChange: next => change({ page: next + 1 }), onPageSizeChange: size => change({ limit: size, page: 1 }),
    }))
  }
  return <AdminContent title={t('title')} items={items} publish={publish} />
}
