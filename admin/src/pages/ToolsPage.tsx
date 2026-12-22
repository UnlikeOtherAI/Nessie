import { useOpenRoute } from '../navigation/useOpenRoute'
import { PageFooter } from '../components/shared/PageBody'
import { useTranslation } from 'react-i18next'
import { OrganizationAdminGate } from '../components/shared/OrganizationAdminGate'
import { Select } from '../components/shared/FormControls'
import { ListToolbar } from '../components/shared/ListToolbar'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { TabBar } from '../components/primitives/TabBar'
import { TOOL_SOURCE_SEGMENTS } from '../components/features/workflow-tools/ToolFilterBar'
import { ToolReviewBar } from '../components/features/workflow-tools/ToolReviewBar'
import { TeamDangerContent } from '../components/features/settings/TeamDangerContent'
import { ToolsTable } from '../components/features/workflow-tools/ToolsTable'
import { isReviewable } from '../components/features/workflow-tools/tool-access'
import { useToolRegistry, type StatusFilter } from '../components/features/workflow-tools/useToolRegistry'
import { useScrollMemory } from '../hooks/useScrollMemory'

const SOURCE_OPTIONS: Array<{ label: string; value: (typeof TOOL_SOURCE_SEGMENTS)[number] }> = [
  { label: 'All', value: 'all' },
  { label: 'Built-in', value: 'builtin' },
  { label: 'Custom', value: 'custom' },
  // The tools a connected app projects; no protocol name in a tab (plan §7).
  { label: 'Apps', value: 'mcp-remote' },
  { label: 'Session', value: 'interactive-session' },
]

const STATUS_OPTIONS: Array<{ label: string; value: StatusFilter }> = [
  { label: 'Any status', value: 'all' },
  { label: 'Active', value: 'active' },
  { label: 'Pending review', value: 'pending_review' },
  { label: 'Disabled', value: 'disabled' },
]

/**
 * Advanced › Tool registry (`/admin/advanced/tools`) — the single, canonical tool
 * surface.
 *
 * Advanced owns the tool registry and Danger tab.
 * Source filters, the table and its pager belong to the tool registry;
 * a tool opens its own screen at `/admin/advanced/tools/:toolId`.
 *
 * Reads the full tool registry (`/api/v1/integrations/mcp/tools`, organisation-management): builtin, MCP and
 * bundle tools with source, transport, tags and status.
 */
export const ToolsPage = () => {
  const navigate = useOpenRoute()
  const { t } = useTranslation('workflowTools')
  const { t: settingsT } = useTranslation('settings')
  const {
    isOrganizationAdmin, canSeeTeamDanger, sourceSegment, setSourceSegment, isDanger, statusFilter, setStatusFilter,
    searchQuery, setSearchQuery, tag, setTag, selectedForReview, setSelectedForReview, toolsQuery, allTools,
    tagOptions, filteredTools, reviewableShown, selectedReviewTools, toggleSelected, pageSize, setPageSize,
    setRequestedPage, totalPages, page, pageTools, toggleAllShown, rangeStart, rangeEnd,
  } = useToolRegistry()
  const scroll = useScrollMemory('tools:list')

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* The header is always rendered: a refusal is a state of this screen,
          not a screen of its own, so Back — and the `h1` the settle focuses —
          never disappears with it
          (docs/navigation/deep-links-and-headers.md §9). Only the body below
          is owner-gated. */}
      <ScreenHeader title={t('page.advanced')} />

      <div
        className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0 py-4"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        <div className="grid gap-3">
          <TabBar
            ariaLabel={t('page.advanced')}
            idPrefix="advanced"
            items={[...SOURCE_OPTIONS, ...(canSeeTeamDanger
              ? [{ label: settingsT('danger.title'), tone: 'danger' as const, value: 'danger' as const }] : [])]}
            onChange={(next) => {
              setSourceSegment(next)
              setRequestedPage(0)
            }}
            value={sourceSegment}
          />
          <div aria-label={isDanger ? settingsT('danger.title') : t('page.registryTitle')}
            id={`advanced-tabpanel-${sourceSegment}`} role="tabpanel">
            {isDanger ? <TeamDangerContent /> : <OrganizationAdminGate><div className="grid gap-3">
              <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
                {t('page.subtitle')}
              </p>
              <ListToolbar
                search={{
                  label: t('page.search'),
                  onChange: (value) => {
                    setSearchQuery(value)
                    setRequestedPage(0)
                  },
                  placeholder: t('page.searchPlaceholder'),
                  value: searchQuery,
                }}
              >
                <Select
                  aria-label={t('page.filterStatus')}
                  onChange={(event) => {
                    setStatusFilter(event.target.value as StatusFilter)
                    setRequestedPage(0)
                  }}
                  size="compact"
                  value={statusFilter}
                >
                  {STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </Select>
                {tagOptions.length > 0 ? (
                  <Select
                    aria-label={t('page.filterTag')}
                    onChange={(event) => {
                      setTag(event.target.value || undefined)
                      setRequestedPage(0)
                    }}
                    size="compact"
                    value={tag ?? ''}
                  >
                    <option value="">{t('page.allTags')}</option>
                    {tagOptions.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </Select>
                ) : null}
              </ListToolbar>

              <ToolReviewBar
                onClearSelection={() => setSelectedForReview(new Set())}
                reviewableCount={reviewableShown.length}
                selectedTools={selectedReviewTools}
              />

              <ToolsTable
                emptyMessage={
                  allTools.length === 0
                    ? t('page.emptyRegistry')
                    : t('page.noMatches')
                }
                isLoading={toolsQuery.isPending}
                isReviewable={isReviewable}
                onOpen={(toolId) => void navigate(`/admin/advanced/tools/${toolId}`)}
                onToggleSelected={toggleSelected}
                onToggleAllShown={toggleAllShown}
                selectedForReview={selectedForReview}
                tools={pageTools}
              />
            </div></OrganizationAdminGate>}
          </div>
        </div>
      </div>

      {/* The registry's empty or single-page list keeps its size control,
          and the table above it does not grow and shrink as pages change. */}
      {isOrganizationAdmin && !isDanger ? <PageFooter><PaginationFooter
        canNext={page < totalPages - 1}
        canPrevious={page > 0}
        label={
          filteredTools.length === 0
            ? t('page.noTools')
            : t('page.range', { start: rangeStart, end: rangeEnd, count: filteredTools.length })
        }
        onPageChange={setRequestedPage}
        onPageSizeChange={(next) => {
          setPageSize(next)
          setRequestedPage(0)
        }}
        page={page}
        pageCount={totalPages}
        pageSize={pageSize}
      /></PageFooter> : null}
    </div>
  )
}
