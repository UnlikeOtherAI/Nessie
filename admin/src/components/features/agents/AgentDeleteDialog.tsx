import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../lib/api-client'
import { useDeleteAgent } from '../../../facades/agents/mutations'
import { useDownloadAgentDocuments } from '../../../facades/agents/document-download'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { ConfirmDialog } from '../../shared/ConfirmDialog'

/** One confirmation for the list and Settings, with an optional document backup. */
export const AgentDeleteDialog = ({ agent, onClose, onDeleted }: {
  agent: AgentRecord | null
  onClose: () => void
  onDeleted?: () => void
}) => {
  const { t } = useTranslation('agents')
  const { t: commonT } = useTranslation('common')
  const remove = useDeleteAgent()
  const download = useDownloadAgentDocuments()
  return <ConfirmDialog
    body={<div className="grid gap-3">
      <p>{agent ? t('list.deleteBody', { name: agent.name }) : ''}</p>
      <div>
        <button className="admin-button admin-button-secondary" type="button"
          disabled={remove.isPending || download.isPending}
          onClick={() => { if (agent) download.mutate(agent) }}>
          {t(download.isPending ? 'list.preparingZip' : download.isSuccess ? 'list.downloadAgain' : 'list.downloadZip')}
        </button>
      </div>
      {download.isSuccess ? <p role="status">{t('list.zipStarted')}</p> : null}
      {download.isError ? <p role="alert" className="text-[color:var(--danger-text)]">
        {t(download.error instanceof RangeError ? 'list.downloadLimit' : 'list.downloadFailed')}
      </p> : null}
      {remove.isError ? <p role="alert" className="text-[color:var(--danger-text)]">
        {formErrorMessage(remove.error, t('list.deleteFailed'))}
      </p> : null}
    </div>}
    cancelLabel={commonT('cancel')}
    confirmLabel={t('list.deleteAgent')}
    destructive
    onCancel={onClose}
    onConfirm={() => {
      if (!agent) return
      // `useDeleteAgent` awaits query invalidation, which can unmount this dialog on
      // the agent detail route before TanStack Query notifies `mutate`'s `onSuccess`.
      void remove.mutateAsync(agent.id).then(
        () => {
          onClose()
          onDeleted?.()
        },
        () => undefined,
      )
    }}
    open={agent !== null}
    pending={remove.isPending || download.isPending}
    stackActionsOnPhone
    title={agent ? t('list.deleteTitleNamed', { name: agent.name }) : t('list.deleteTitle')}
  />
}
