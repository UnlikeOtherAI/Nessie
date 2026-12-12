import { useTranslation } from 'react-i18next'
import { KINDS, type SearchCoverageEntry } from '@nessie/schemas'

const linesFor = (
  entry: SearchCoverageEntry,
  t: ReturnType<typeof useTranslation<'search'>>['t'],
): string[] => {
  const kind = t(KINDS[entry.kind].labelKey)
  if (entry.state === 'partial') {
    const failed = entry.sources?.filter((source) => source.state !== 'searched') ?? []
    return [failed.length > 0
      ? t('coverage.partialSources', { kind, sources: failed.map((source) => source.label).join(', ') })
      : t('coverage.partial', { kind })]
  }
  if (entry.state === 'timed_out') return [t('coverage.timedOut', { kind })]
  if (entry.state === 'unavailable') return [t('coverage.unavailable', { kind })]
  if (entry.state === 'not_connected') return [t('coverage.notConnected', { kind })]
  if (entry.state === 'not_offered' && entry.reason === 'section_disabled') {
    return [t('coverage.sectionDisabled', { kind })]
  }
  return []
}

/** One honest line for each kind that was only partly searched, failed, or left out. */
export const SearchCoverage = ({
  coverage,
  compact = false,
}: {
  coverage: readonly SearchCoverageEntry[]
  compact?: boolean
}) => {
  const { t } = useTranslation('search')
  const rows = coverage.flatMap((entry) => {
    const lines = linesFor(entry, t)
    return lines.length > 0 ? [{ entry, line: lines[0] ?? '' }] : []
  })
  if (rows.length === 0) return null

  return (
    <div className={['space-y-1', compact ? 'px-3 pb-2 pt-1' : 'px-3 pb-4'].join(' ')}>
      {rows.map(({ entry, line }) => (
        <p
          className={['text-xs', entry.state === 'partial' || entry.state === 'timed_out' || entry.state === 'unavailable'
            ? 'text-[color:var(--warning-text)]'
            : 'text-[color:var(--tx3)]'].join(' ')}
          data-coverage-kind={entry.kind}
          data-coverage-state={entry.state}
          key={entry.kind}
        >
          {line}
        </p>
      ))}
    </div>
  )
}
