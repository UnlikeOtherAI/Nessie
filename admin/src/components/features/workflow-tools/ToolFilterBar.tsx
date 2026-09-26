import { useTranslation } from 'react-i18next'
import type { ToolRegistryEntryStatus } from '@nessie/schemas'
import { TabBar } from '../../primitives/TabBar'

/**
 * Tool list filters. Source is the primary mental model ("where does this
 * tool come from") so it gets the segmented strip; status and tag are
 * narrowing dimensions and collapse into quiet selects on one row.
 */

type ToolFilterBarProps = {
  onSourceChange: (next: SourceSegment) => void
  onStatusChange: (next?: ToolRegistryEntryStatus) => void
  onTagChange: (next?: string) => void
  source: SourceSegment
  status?: ToolRegistryEntryStatus
  tag?: string
  tagOptions: string[]
}

// The strip's segments, and what `?source=` is validated against. 'all' is
// the strip's name for "no source narrowing" — the page maps it to undefined
// for the request. `executor` is a ToolRegistrySource with no segment here on
// purpose, so the union is spelled out rather than derived from the source
// type: a value the strip cannot show must not be reachable through `?source=`.
export const TOOL_SOURCE_SEGMENTS = [
  'all',
  'builtin',
  'custom',
  'mcp-remote',
  'interactive-session',
] as const

export type SourceSegment = (typeof TOOL_SOURCE_SEGMENTS)[number]

const SOURCE_OPTIONS: Array<{ key: string; value: SourceSegment }> = [
  { key: 'source.all', value: 'all' },
  { key: 'source.builtin', value: 'builtin' },
  { key: 'source.custom', value: 'custom' },
  { key: 'source.mcp', value: 'mcp-remote' },
  { key: 'source.session', value: 'interactive-session' },
]

const STATUS_OPTIONS: Array<{ key: string; value: '' | ToolRegistryEntryStatus }> = [
  { key: 'status.any', value: '' },
  { key: 'status.active', value: 'active' },
  { key: 'status.pendingReview', value: 'pending_review' },
  { key: 'status.disabled', value: 'disabled' },
]

export const ToolFilterBar = ({
  onSourceChange,
  onStatusChange,
  onTagChange,
  source,
  status,
  tag,
  tagOptions,
}: ToolFilterBarProps) => {
  const { t } = useTranslation('workflowTools')
  const sourceOptions = SOURCE_OPTIONS.map(({ key, value }) => ({ label: t(key), value }))
  const statusOptions = STATUS_OPTIONS.map(({ key, value }) => ({ label: t(key), value }))
  return (
  <div className="grid gap-2">
    <TabBar<SourceSegment>
      ariaLabel={t('page.filterSource')}
      fullWidth
      items={sourceOptions}
      onChange={onSourceChange}
      role="radiogroup"
      size="sm"
      value={source}
    />
    <div className="flex gap-2">
      <select
        aria-label={t('page.filterStatus')}
        className="admin-input admin-input-compact flex-1"
        onChange={(event) =>
          onStatusChange(
            event.target.value === ''
              ? undefined
              : (event.target.value as ToolRegistryEntryStatus),
          )
        }
        value={status ?? ''}
      >
        {statusOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {tagOptions.length > 0 ? (
        <select
          aria-label={t('page.filterTag')}
          className="admin-input admin-input-compact flex-1"
          onChange={(event) => onTagChange(event.target.value || undefined)}
          value={tag ?? ''}
        >
          <option value="">{t('status.tagAll')}</option>
          {tagOptions.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  </div>
  )
}
