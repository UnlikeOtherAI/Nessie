import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import type { FindingSummary } from '../../../lib/deep-test-model'
import { severityCounts, type FindingGroup } from '../../../lib/deep-test-triage'
import { SeverityCounts, useDeepTestWords } from './deep-test-words'
import { TickBox } from './TickBox'

/**
 * The findings as groups: one tick decides about a whole group, and opening it shows what is in it.
 * It is how somebody gets through a review that found hundreds.
 */
export const FindingGroupsTable = ({ empty, groups, onOpen, onTick, ticked, withTracks }: {
  empty: ReactNode
  groups: FindingGroup[]
  onOpen: (group: FindingGroup) => void
  onTick?: (rows: readonly FindingSummary[], on: boolean) => void
  ticked: ReadonlySet<string>
  withTracks: boolean
}) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const name = (group: FindingGroup) => words.group(group, withTracks)
  // Groups of one severity each would only say it twice.
  const mixed = groups.some((group) => group.by !== 'severity')
  const columns: DataTableColumn<FindingGroup>[] = [
    ...(onTick ? [{
      compact: true, key: 'tick', width: '3rem', header: t('triage.selection'), headerSrOnly: true,
      render: (group: FindingGroup) => {
        const some = group.findings.filter((finding) => ticked.has(finding.id)).length
        return <TickBox checked={some === group.findings.length} label={t('triage.select', { title: name(group) })}
          onChange={(on) => onTick(group.findings, on)} some={some > 0} />
      },
    }] : []),
    { key: 'group', header: t(`triage.by.${groups[0]?.by ?? 'severity'}`), render: (group) => (
      <div className="grid min-w-0 gap-1">
        <span className={group.by === 'area' ? 'break-all font-mono text-sm text-[color:var(--tx)]'
          : 'whitespace-normal font-medium text-[color:var(--tx)]'}>{name(group)}</span>
        {mixed ? <span className="@3xl:hidden"><SeverityCounts counts={severityCounts(group.findings)} /></span> : null}
      </div>
    ) },
    ...(mixed ? [{ key: 'severities', header: t('findings.severity'), hideWhenNarrow: true, width: '19rem',
      render: (group: FindingGroup) => <SeverityCounts counts={severityCounts(group.findings)} /> }] : []),
    // The severities are counts already, and a narrow screen has no room for their sum beside them.
    { align: 'right', key: 'count', header: t('findings.label'), hideWhenNarrow: mixed, width: '6.5rem',
      render: (group) => <span className="tabular-nums text-[color:var(--tx2)]">{words.number(group.findings.length)}</span> },
  ]
  return (
    <DataTable
      columns={columns}
      empty={empty}
      expandable={false}
      label={t('triage.groupsLabel')}
      layout="fixed"
      onRowClick={onOpen}
      rowActionLabel={(group) => t('findings.open', { title: name(group) })}
      rowKey={(group) => group.key}
      rows={groups}
    />
  )
}
