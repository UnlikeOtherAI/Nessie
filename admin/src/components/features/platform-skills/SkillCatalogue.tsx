import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import type { CatalogClassification } from '@nessie/schemas'
import { SkillClassification } from './SkillClassification'

/** One list for management and agent choice; draft/private details never enter a published projection. */
export const SkillCatalogue = <T extends { id: string; name: string; description: string; category: string;
  classification?: CatalogClassification }>({
  rows, loading, onOpen, renderControl, renderStatus, onClear,
}: { rows: T[]; loading?: boolean; onOpen: (skill: T) => void;
  renderControl?: { header: string; render: (skill: T) => ReactNode; width?: string };
  renderStatus?: (skill: T) => ReactNode; onClear?: () => void }) => {
  const { t } = useTranslation('platformSkills')
  // A row opens the skill; its own controls must not.
  const control = (row: T) => renderControl ? <div onClick={event => event.stopPropagation()}
    onKeyDown={event => event.stopPropagation()}>{renderControl.render(row)}</div> : null
  return <DataTable expandable={false} label={t('title')} layout="fixed" loading={loading}
    onRowClick={onOpen} rowKey={row => row.id} rows={rows} emptyRow={<div className="grid justify-items-start gap-3 py-6">
      <p>{t(onClear ? 'noMatches' : 'noneAvailable')}</p>{onClear ? <button className="admin-button admin-button-secondary"
        onClick={onClear} type="button">{t('clearSearch')}</button> : null}</div>}
    columns={[
      { key: 'name', header: t('name'), render: row => <div className="grid gap-1">
        <span className="font-medium">{row.name}</span>
        <span className="text-[color:var(--tx2)]">{row.description}</span>
        <span className="text-xs text-[color:var(--tx3)] @3xl:hidden">{row.category}</span>
        {row.classification ? <div><SkillClassification value={row.classification} /></div> : null}
        {/* Too narrow for a column of its own, the row's controls sit under what they act on. */}
        {renderControl ? <div className="pt-1 @3xl:hidden">{control(row)}</div> : null}
      </div> },
      { key: 'category', header: t('category'), hideWhenNarrow: true, render: row => row.category },
      ...(renderStatus ? [{ key: 'status', header: t('status'), render: renderStatus }] : []),
      ...(renderControl ? [{ key: 'choice', header: renderControl.header, headerSrOnly: true, hideWhenNarrow: true,
        width: renderControl.width ?? '11rem', render: control }] : []),
    ]} />
}
