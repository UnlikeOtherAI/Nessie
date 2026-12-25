import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { ToolRegistryEntryStatus, ToolRegistrySource } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useTeamArchiveAccess } from '../../../facades/auth/team-archive'
import { usePageSizePreference } from '../../../facades/pagination/usePageSizePreference'
import { useMcpToolRegistry } from '../../../facades/tool-grants/hooks'
import {
  matchesDeepWaterInstanceFilter,
  readDeepWaterInstanceFilter,
} from '../../../facades/tools/deep-water-tool-filter'
import {
  matchesMcpInstanceToolFilter,
  readMcpInstanceToolFilter,
} from '../../../facades/tools/mcp-instance-tool-filter'
import { useTabParam } from '../../../navigation/useTabParam'
import { createListPageStore } from '../../shared/list-page-state'
import { TOOL_SOURCE_SEGMENTS } from './ToolFilterBar'
import { isReviewable } from './tool-access'

const toolsListStore = createListPageStore()
const ADVANCED_VIEWS = [...TOOL_SOURCE_SEGMENTS, 'danger'] as const
export const STATUS_FILTERS = ['all', 'active', 'pending_review', 'disabled'] as const
export type StatusFilter = (typeof STATUS_FILTERS)[number]

export function useToolRegistry() {
  // Still the page's own flag: the registry read below stays disabled for a
  // non-owner, exactly as it is behind `OrganizationAdminGate`'s refusal.
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const archiveAccess = useTeamArchiveAccess()
  const canSeeTeamDanger = archiveAccess.isSuccess && archiveAccess.data?.visible === true
  const [searchParams, setSearchParams] = useSearchParams()
  const deepWaterInstanceId = readDeepWaterInstanceFilter(searchParams)
  // `?instance=…&status=pending_review` narrows the owner review to tools from
  // one connection when setup identifies unreviewed tools.
  const instanceId = readMcpInstanceToolFilter(searchParams)

  // Source, status and the search phrase are all part of what the list shows,
  // so they live in the URL (docs/navigation/overview.md §1, "Tab hosts"):
  // `/admin/advanced/tools?source=mcp-remote&status=pending_review` is linkable and
  // survives a refresh.
  const [sourceSegment, setSourceSegment] = useTabParam('source', ADVANCED_VIEWS, 'all')
  const isDanger = sourceSegment === 'danger'
  const [statusFilter, setStatusFilter] = useTabParam('status', STATUS_FILTERS, 'all')
  const source: ToolRegistrySource | undefined =
    sourceSegment === 'all' || isDanger ? undefined : sourceSegment
  const status: ToolRegistryEntryStatus | undefined =
    statusFilter === 'all' ? undefined : statusFilter

  const searchQuery = searchParams.get('search') ?? ''
  const setSearchQuery = useCallback((next: string) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      if (next) params.set('search', next)
      else params.delete('search')
      return params
    }, { replace: true })
  }, [setSearchParams])

  const [tag, setTag] = useState<string | undefined>()
  const [selectedForReview, setSelectedForReview] = useState<ReadonlySet<string>>(
    () => new Set(),
  )

  const toolsQuery = useMcpToolRegistry({ source, status }, isOrganizationAdmin && !isDanger)
  const allTools = useMemo(() => toolsQuery.data ?? [], [toolsQuery.data])

  const tagOptions = useMemo(() => {
    const set = new Set<string>()
    for (const tool of allTools) {
      for (const value of tool.tags) set.add(value)
    }
    return Array.from(set).sort()
  }, [allTools])

  const filteredTools = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return allTools
      .filter((tool) => {
        if (!matchesDeepWaterInstanceFilter(tool, deepWaterInstanceId)) return false
        if (!matchesMcpInstanceToolFilter(tool, instanceId)) return false
        if (tag && !tool.tags.includes(tag)) return false
        if (!query) return true
        return (
          tool.label.toLowerCase().includes(query)
          || tool.toolId.toLowerCase().includes(query)
          || tool.description.toLowerCase().includes(query)
        )
      })
      .sort((left, right) => left.label.localeCompare(right.label))
  }, [allTools, deepWaterInstanceId, instanceId, searchQuery, tag])

  const reviewableShown = useMemo(
    () => filteredTools.filter(isReviewable),
    [filteredTools],
  )
  const selectedReviewTools = useMemo(
    () => reviewableShown.filter((tool) => selectedForReview.has(tool.id)),
    [reviewableShown, selectedForReview],
  )
  const toggleSelected = useCallback((toolId: string) => {
    setSelectedForReview((current) => {
      const next = new Set(current)
      if (next.has(toolId)) next.delete(toolId)
      else next.add(toolId)
      return next
    })
  }, [])

  const [initialState] = useState(toolsListStore.load)
  const [pageSize, setPageSize] = usePageSizePreference('tools')
  const [requestedPage, setRequestedPage] = useState(initialState.page)

  const totalPages = Math.max(1, Math.ceil(filteredTools.length / pageSize))
  const page = Math.min(requestedPage, totalPages - 1)
  const pageTools = filteredTools.slice(page * pageSize, page * pageSize + pageSize)
  const toggleAllShown = (selected: boolean) => {
    setSelectedForReview((current) => {
      const next = new Set(current)
      for (const tool of pageTools.filter(isReviewable)) {
        if (selected) next.add(tool.id)
        else next.delete(tool.id)
      }
      return next
    })
  }
  const rangeStart = filteredTools.length === 0 ? 0 : page * pageSize + 1
  const rangeEnd = Math.min((page + 1) * pageSize, filteredTools.length)

  useEffect(() => {
    toolsListStore.save({ page })
  }, [page])

  return {
    isOrganizationAdmin, canSeeTeamDanger, sourceSegment, setSourceSegment, isDanger, statusFilter, setStatusFilter,
    searchQuery, setSearchQuery, tag, setTag, selectedForReview, setSelectedForReview, toolsQuery, allTools,
    tagOptions, filteredTools, reviewableShown, selectedReviewTools, toggleSelected, pageSize, setPageSize,
    setRequestedPage, totalPages, page, pageTools, toggleAllShown, rangeStart, rangeEnd,
  }
}
