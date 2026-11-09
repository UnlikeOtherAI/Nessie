import { useTranslation } from 'react-i18next'
import type { McpToolRegistryRecord } from '../../../facades/tool-grants/hooks'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { ToolListRow } from './ToolListRow'

type ToolsTableProps = {
  emptyMessage: string
  isLoading: boolean
  isReviewable: (tool: McpToolRegistryRecord) => boolean
  onOpen: (toolId: string) => void
  onToggleSelected: (toolId: string) => void
  onToggleAllShown: (selected: boolean) => void
  selectedForReview: ReadonlySet<string>
  tools: McpToolRegistryRecord[]
}

export const ToolsTable = ({
  emptyMessage,
  isLoading,
  isReviewable,
  onOpen,
  onToggleSelected,
  onToggleAllShown,
  selectedForReview,
  tools,
}: ToolsTableProps) => {
  const { t } = useTranslation('workflowTools')
  const reviewable = tools.filter(isReviewable)
  const selectedCount = reviewable.filter(tool => selectedForReview.has(tool.id)).length
  const columns: DataTableColumn<McpToolRegistryRecord>[] = [
    {
      key: 'select',
      header: reviewable.length > 0 ? <input
        aria-label={t('review.selectAll')}
        checked={selectedCount === reviewable.length}
        className="h-4 w-4 accent-[var(--accent)]"
        onChange={event => onToggleAllShown(event.target.checked)}
        ref={node => { if (node) node.indeterminate = selectedCount > 0 && selectedCount < reviewable.length }}
        type="checkbox"
      /> : <span className="sr-only">{t('table.select')}</span>,
      width: '2.75rem',
      compact: true,
      render: (tool) => isReviewable(tool) ? (
        <input
          aria-label={t('table.selectTool', { tool: tool.label })}
          checked={selectedForReview.has(tool.id)}
          className="h-4 w-4 accent-[var(--accent)]"
          onChange={() => onToggleSelected(tool.id)}
          // The row opens the tool; ticking it for review must not do both.
          onClick={(event) => event.stopPropagation()}
          type="checkbox"
        />
      ) : null,
    },
    {
      key: 'tool',
      header: t('table.tool'),
      render: (tool) => <ToolListRow tool={tool} />,
    },
    {
      key: 'source',
      header: t('table.source'),
      hideBelow: 'md',
      width: '8rem',
      render: (tool) => {
        const sourceKey: Record<string, string> = {
          builtin: 'badge.source.builtin',
          custom: 'badge.source.custom',
          executor: 'badge.source.executor',
          'mcp-remote': 'badge.source.mcp',
          'interactive-session': 'badge.source.session',
        }
        return <span className="text-xs text-[color:var(--tx2)]">{t(sourceKey[tool.source] ?? tool.source)}</span>
      },
    },
    {
      key: 'tags',
      header: t('table.tags'),
      hideBelow: 'lg',
      width: '10rem',
      render: (tool) => <span className="text-xs text-[color:var(--tx3)]">{tool.tags.join(', ') || '—'}</span>,
    },
  ]

  return (
    <DataTable
      columns={columns}
      emptyRow={emptyMessage}
      expandable={false}
      label={t('table.label')}
      layout="fixed"
      loading={isLoading}
      rows={tools}
      rowKey={(tool) => tool.id}
      onRowClick={(tool) => onOpen(tool.id)}
      rowActionLabel={(tool) => `${t('table.open')} ${tool.label}`}
    />
  )
}
