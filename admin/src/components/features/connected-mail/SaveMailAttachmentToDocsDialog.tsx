import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { type MailAddress, useSaveMailAttachmentToDocs } from '../../../facades/mail/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { KnowledgeDocumentPicker } from '../knowledge/KnowledgeDocumentPicker'

export type SaveToDocsTarget = {
  attachmentIndex: number
  filename: string
  messageId: string
  threadId: string
}

export const SaveMailAttachmentToDocsDialog = ({
  address,
  onClose,
  target,
}: {
  address: MailAddress | null
  onClose: () => void
  target: SaveToDocsTarget | null
}) => {
  const { t } = useTranslation('mailConnections')
  const { pushToast } = useToasts()
  const openRoute = useOpenRoute()
  const saveToDocs = useSaveMailAttachmentToDocs()

  const [spaceId, setSpaceId] = useState('')
  const [parentPageId, setParentPageId] = useState<string | undefined>(undefined)
  const [title, setTitle] = useState('')
  const [confirmSharedSpaceOpen, setConfirmSharedSpaceOpen] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!target) return
    setTitle(target.filename)
    setErrorMessage(null)
    setConfirmSharedSpaceOpen(false)
  }, [target])

  const submit = (confirmSharedSpace: boolean) => {
    if (!address || !target || !spaceId) return
    setErrorMessage(null)
    saveToDocs.mutate(
      {
        address,
        attachmentIndex: target.attachmentIndex,
        input: {
          ...(confirmSharedSpace ? { confirmSharedSpace: true } : {}),
          ...(parentPageId ? { parentPageId } : {}),
          spaceId,
          ...(title.trim() ? { title: title.trim() } : {}),
        },
        messageId: target.messageId,
        threadId: target.threadId,
      },
      {
        onError: (error) => {
          if (error instanceof ApiClientError && error.code === 'CONFIRM_SHARED_SPACE_REQUIRED') {
            setConfirmSharedSpaceOpen(true)
            return
          }
          setErrorMessage(formErrorMessage(error, t('attachments.saveToDocsFailed')))
        },
        onSuccess: (result) => {
          setConfirmSharedSpaceOpen(false)
          pushToast({
            actionLabel: t('attachments.openInDocs'),
            body: result.title,
            onOpen: () => void openRoute(`/knowledge-base/spaces/${result.spaceId}`),
            title: t('attachments.savedToDocsTitle'),
          })
          onClose()
        },
      },
    )
  }

  return (
    <>
      <Dialog
        dismissDisabled={saveToDocs.isPending}
        footer={(
          <>
            <button
              className="admin-button admin-button-secondary"
              disabled={saveToDocs.isPending}
              onClick={onClose}
              type="button"
            >
              {t('compose.cancel')}
            </button>
            <button
              className="admin-button admin-button-primary"
              disabled={!spaceId || saveToDocs.isPending}
              onClick={() => submit(false)}
              type="button"
            >
              {saveToDocs.isPending ? t('attachments.savingToDocs') : t('attachments.saveToDocs')}
            </button>
          </>
        )}
        onClose={onClose}
        open={Boolean(target)}
        title={t('attachments.saveToDocs')}
      >
        <div className="grid gap-3">
          <KnowledgeDocumentPicker
            label={t('attachments.selectDestination')}
            mode="folder"
            onSelect={(selection) => {
              setSpaceId(selection.spaceId)
              setParentPageId(selection.page?.id)
            }}
            selectedId={parentPageId}
            selectedSpaceId={spaceId || undefined}
            spaceLabel={t('attachments.selectSpace')}
          />
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('attachments.documentTitle')}</span>
            <input
              className="admin-input"
              onChange={(event) => setTitle(event.target.value)}
              type="text"
              value={title}
            />
          </label>
          <FormError>{errorMessage}</FormError>
        </div>
      </Dialog>

      <ConfirmDialog
        blocking
        body={t('attachments.confirmSharedSpaceBody')}
        cancelLabel={t('compose.cancel')}
        confirmLabel={t('attachments.confirmSharedSpaceAction')}
        onCancel={() => setConfirmSharedSpaceOpen(false)}
        onConfirm={() => submit(true)}
        open={confirmSharedSpaceOpen}
        pending={saveToDocs.isPending}
        title={t('attachments.confirmSharedSpaceTitle')}
      />
    </>
  )
}
