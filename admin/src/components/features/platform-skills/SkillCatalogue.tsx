import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'

/** One list for management and agent choice; draft/private details never enter a published projection. */
export const SkillCatalogue = <T extends { id: string; name: string; description: string; category: string }>({
  rows, loading, onOpen, renderControl, renderStatus,
}: { rows: T[]; loading?: boolean; onOpen: (skill: T) => void;
  renderControl?: (skill: T) => ReactNode; renderStatus?: (skill: T) => ReactNode }) => {
  const { t } = useTranslation('platformSkills')
  return <DataTable expandable={false} label={t('title')} layout="fixed" loading={loading}
    onRowClick={onOpen} rowKey={row => row.id} rows={rows} emptyRow={<p className="py-6">{t('noMatches')}</p>}
    columns={[
      { key: 'name', header: t('name'), render: row => <div className="grid gap-1">
        <span className="font-medium">{row.name}</span>
        <span className="text-[color:var(--tx2)]">{row.description}</span>
        <span className="text-xs text-[color:var(--tx3)] @3xl:hidden">{row.category}</span>
      </div> },
      { key: 'category', header: t('category'), hideWhenNarrow: true, render: row => row.category },
      ...(renderStatus ? [{ key: 'status', header: t('status'), render: renderStatus }] : []),
      ...(renderControl ? [{ key: 'choice', header: t('loadMode'), width: '11rem', render: (row: T) =>
        <div onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
          {renderControl(row)}</div> }] : []),
    ]} />
}
