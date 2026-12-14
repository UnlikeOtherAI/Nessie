import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useExecutorList, type ExecutorListRecord } from '../../../facades/executors/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { retainedIssuerReviewPath } from '../../../lib/retained-import-navigation'
import { Dialog } from '../../shared/Dialog'
import { DataTable } from '../../shared/DataTable'
import { QueryState } from '../../shared/QueryState'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { RetainedImportPanel } from './RetainedImportPanel'

const ComputerChoice = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('executors')
  const list = useExecutorList('retainedComputers')
  const navigate = useOpenRoute()
  return <Dialog open onClose={onClose} title={t('retainedImport.computer')}
    footer={<PaginationFooter {...list} />}>
    <QueryState query={list.query} loadingLabel={t('retainedImport.loading')} errorLabel={t('retainedImport.unavailable')}>
      {() => <DataTable<ExecutorListRecord> expandable={false} columns={[{ key: 'computer', header: t('retainedImport.computer'),
        render: computer => computer.label }]} rows={list.items} rowKey={computer => computer.id}
        label={t('retainedImport.computer')} empty={<p>{t('retainedImport.noComputers')}</p>}
        onRowClick={computer => void navigate(retainedIssuerReviewPath(computer.id))}
        rowActionLabel={computer => t('retainedImport.chooseComputer', { computer: computer.label })} />}
    </QueryState>
  </Dialog>
}

/** Same in-context door on global lists and on a computer's Sessions tab. */
export const RetainedImportDoorway = ({ executorId, onOpen }: { executorId?: string; onOpen: () => void }) => {
  const { t } = useTranslation('executors')
  const [params] = useSearchParams()
  const context = useTeamContentContext()
  const [choosing, setChoosing] = useState(false)
  const open = (choosing && params.get('source') === 't3') || params.has('retainedImport')
    || params.has('retainedEnrollment') || params.has('retainedGrant')
  if (executorId && open) return <RetainedImportPanel key={`${context.generation}:${executorId}`} executorId={executorId} />
  return <div>
    <button className="admin-button admin-button-secondary" type="button" onClick={() => {
      setChoosing(true)
      if (executorId) onOpen()
    }}>{t('retainedImport.discover')}</button>
    {choosing && !executorId ? <ComputerChoice onClose={() => setChoosing(false)} /> : null}
  </div>
}
