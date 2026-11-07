import { kindLabelForRow } from './finder-sort'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { Checkbox } from '../../../primitives/Checkbox'
import { DataTable } from '../../../shared/DataTable'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import type { FinderMenus } from './finder-menu-types'
import type { FinderPageAction } from './useFinderPageActions'

/** One checkbox picker for the folder shown by tree, list, columns and project Docs. */
export const FinderBulkSelection = ({ rows, initialIds, canWrite, menus, onClose, folderName }: {
  folderName: string
  rows: KnowledgePageRecord[]
  initialIds: readonly string[]
  canWrite: boolean
  menus: FinderMenus
  onClose: () => void
}) => {
  const { t } = useTranslation('knowledgeFinder')
  const [ids, setIds] = useState(() => new Set(initialIds))
  const available = rows.filter(page => !page.transfer)
  const selected = available.filter(page => ids.has(page.id))
  const writable = canWrite && selected.every(page => !page.publishedReadOnly)
  const pending = menus.downloadPending
  const run = (action: FinderPageAction): void => {
    menus.selectAction(action, selected)
  }
  return <Dialog open={!menus.pageActionOpen} size="lg" title={t('bulk.title', { folder: folderName })} onClose={onClose} dismissDisabled={pending}
    footer={<FormActions className="py-3 [&>div]:w-full [&>div]:flex-wrap [&>div]:justify-end">
      <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose}
        type="button">{t('cancel')}</button>
      {canWrite ? <>
        <button className="admin-button admin-button-danger" disabled={!selected.length || !writable || pending}
          onClick={() => run('delete')} type="button">{t('delete')}</button>
        <button className="admin-button admin-button-secondary" disabled={!selected.length || !writable || pending}
          onClick={() => run('move')} type="button">{t('moveTo')}</button>
      </> : null}
      <button className="admin-button admin-button-primary" disabled={!selected.length || pending}
        onClick={() => run('downloadZip')} type="button">{t(pending ? 'bulk.preparing' : 'bulk.download')}</button>
    </FormActions>}>
    <p className="mb-2 text-sm text-[color:var(--tx2)]">{t(canWrite ? 'bulk.hint' : 'bulk.readHint')}</p>
    <Checkbox checked={available.length > 0 && selected.length === available.length}
      disabled={pending || !available.length}
      label={t('bulk.selectAll')} target="touch"
      onChange={checked => setIds(new Set(checked ? available.map(page => page.id) : []))} />
    <p className="mb-2 text-sm text-[color:var(--tx2)]" role="status">
      {t('bulk.selected', { count: selected.length })}
    </p>
    {selected.length > 0 && canWrite && !writable ? <p className="mb-2 text-sm text-[color:var(--tx2)]">
      {t('bulk.readOnly')}
    </p> : null}
    <DataTable expandable={false} label={t('documents')} rowKey={page => page.id} rows={rows}
      columns={[{ key: 'selection', header: t('documents'), render: page => <Checkbox
        checked={ids.has(page.id)} disabled={pending || Boolean(page.transfer)} label={page.title} description={kindLabelForRow(page)} target="touch"
        onChange={checked => setIds(previous => {
          const next = new Set(previous)
          if (checked) next.add(page.id)
          else next.delete(page.id)
          return next
        })} /> }]} />
  </Dialog>
}
