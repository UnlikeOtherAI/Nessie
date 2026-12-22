import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetToolRegistryStatus } from '../../../facades/tool-grants/hooks'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { TOOL_SOURCE_SEGMENTS } from '../../../components/features/workflow-tools/ToolFilterBar'
import { isReviewable } from '../../../components/features/workflow-tools/tool-access'
import { STATUS_FILTERS, useToolRegistry } from '../../../components/features/workflow-tools/useToolRegistry'
import { AdminContent, useAdminList } from './AdminContent'
import { ArchiveTeam } from './ArchiveTeam'
import { useToolLabels } from './useToolLabels'

export default function Tools({ publish }: AdminPublisher) {
  const { t } = useTranslation('workflowTools')
  const { t: common } = useTranslation('common')
  const { t: settings } = useTranslation('settings')
  const { t: shell } = useTranslation('shell')
  const { state, footer } = useAdminList()
  const labels = useToolLabels()
  const open = useOpenRoute()
  const [reviewing, review] = useState(false)
  const verdict = useSetToolRegistryStatus()
  const {
    isOrganizationAdmin, canSeeTeamDanger, sourceSegment, setSourceSegment, isDanger, statusFilter, setStatusFilter,
    searchQuery, setSearchQuery, tag, setTag, selectedForReview, setSelectedForReview, toolsQuery, allTools,
    tagOptions, filteredTools, reviewableShown, selectedReviewTools, toggleSelected, pageSize, setPageSize,
    setRequestedPage, totalPages, page, pageTools, toggleAllShown, rangeStart, rangeEnd,
  } = useToolRegistry()
  const title = t('page.advanced')
  const sources = {
    all: t('source.all'), builtin: t('source.builtin'), custom: t('source.custom'),
    'mcp-remote': shell('adminNav.adminNavigation.items.apps'), 'interactive-session': t('source.session'),
    danger: settings('danger.title'),
  }
  const segments = [...TOOL_SOURCE_SEGMENTS, ...(canSeeTeamDanger ? ['danger' as const] : [])]
  const items: AdminItem[] = []
  if (!isDanger || canSeeTeamDanger) items.push({ id: 'source', kind: 'select', label: t('page.filterSource'),
    selected: sourceSegment, choices: segments.map(id => ({ id, label: sources[id],
      run: () => { setSourceSegment(id); setRequestedPage(0) } })) })
  if (isDanger) return <ArchiveTeam title={title} items={items} publish={publish} />
  if (!isOrganizationAdmin) return <AdminContent title={title} publish={publish} items={[...items,
    { id: 'denied', kind: 'empty', label: common('adminAccessRequired') }]} />
  const statuses = { all: t('status.any'), active: t('status.active'),
    pending_review: t('status.pendingReview'), disabled: t('status.disabled') }
  items.push({ id: 'search', kind: 'field', form: 'filter', label: t('page.search'), value: searchQuery,
    placeholder: t('page.searchPlaceholder'), limit: 512,
    run: values => { setSearchQuery(values.search!); setRequestedPage(0) } },
  { id: 'status', kind: 'select', label: t('page.filterStatus'), selected: statusFilter,
    choices: STATUS_FILTERS.map(id => ({ id, label: statuses[id],
      run: () => { setStatusFilter(id); setRequestedPage(0) } })) })
  if (tagOptions.length || tag) items.push({ id: 'tag', kind: 'select', label: t('page.filterTag'),
    selected: tag ? String(tagOptions.indexOf(tag) + 1) : '0',
    choices: [undefined, ...tagOptions].map((value, index) => ({ id: String(index), label: value ?? t('page.allTags'),
      run: () => { setTag(value); setRequestedPage(0) } })) })
  const progress = state(toolsQuery, t('detail.loadToolsError'))
  if (progress) return <AdminContent title={title} items={[...items, ...progress]} publish={publish} />
  if (!filteredTools.length) items.push({ id: 'empty', kind: 'empty',
    label: t(allTools.length ? 'page.noMatches' : 'page.emptyRegistry') })
  const shown = pageTools.filter(isReviewable)
  if (shown.length) items.push({ id: 'all', kind: 'switchRow', label: t('review.selectAll'),
    checked: shown.every(row => selectedForReview.has(row.id)),
    run: () => toggleAllShown(!shown.every(row => selectedForReview.has(row.id))) })
  let sheet: AdminSheet | undefined
  const count = selectedReviewTools.length
  if (count) {
    const clear = () => { review(false); setSelectedForReview(new Set()) }
    items.push({ id: 'review', kind: 'row', label: t('review.selectedTitle'),
      detail: t('review.selectedCount', { selected: count, total: reviewableShown.length }),
      run: () => { verdict.reset(); review(true) } },
    { id: 'clear', kind: 'button', label: t('review.clear'), run: clear })
    if (reviewing) {
      const busy = verdict.isPending
      const close = () => { if (!busy) review(false) }
      const apply = (status: 'active' | 'disabled') => verdict.mutate({
        status, toolRegistryEntryIds: selectedReviewTools.map(row => row.id),
      }, { onSuccess: clear })
      const body: AdminItem[] = [
        { id: 'summary', kind: 'notice', label: selectedReviewTools.map(row => row.label).join('\n') },
        { id: 'help', kind: 'notice', tone: 'warning', label: [t('review.help'), t('review.disableHelp')].join('\n') },
      ]
      if (verdict.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger', label: t('review.batchError') })
      body.push({ id: 'approve', kind: 'button', primary: true, disabled: busy,
        label: t(busy ? 'review.applying' : 'review.approveSelected'), run: () => apply('active') },
      { id: 'disable', kind: 'button', danger: true, disabled: busy,
        label: t('review.disableSelected'), run: () => apply('disabled') },
      { id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy, run: close })
      sheet = { title: t('review.selectedHeading', { count }), items: body, close }
    }
  }
  pageTools.forEach((tool, index) => {
    items.push({ id: 'tool-' + index, kind: 'row', label: tool.label, detail: [
      labels(tool), tool.toolId, tool.description, tool.tags.join(', '),
    ].filter(Boolean).join('\n'), run: () => void open('/admin/advanced/tools/' + tool.id) })
    if (isReviewable(tool)) items.push({ id: 'select-' + index, kind: 'switchRow',
      label: t('table.selectTool', { tool: tool.label }),
      checked: selectedForReview.has(tool.id), run: () => toggleSelected(tool.id) })
  })
  items.push(...footer({ canNext: page < totalPages - 1, canPrevious: page > 0, page, pageCount: totalPages,
    pageSize, onPageChange: setRequestedPage, onPageSizeChange: size => { setPageSize(size); setRequestedPage(0) },
    label: t('page.range', { start: rangeStart, end: rangeEnd, count: filteredTools.length }) }, true))
  return <AdminContent title={title} items={items} sheet={sheet} publish={publish} />
}
