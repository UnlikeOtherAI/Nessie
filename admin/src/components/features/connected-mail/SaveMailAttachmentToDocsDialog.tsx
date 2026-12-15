import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type MailAddress, useSaveMailAttachmentToDocs } from '../../../facades/mail/hooks'
import { KnowledgeDocumentPicker } from '../knowledge/KnowledgeDocumentPicker'
import { MailBridgeActionDialog } from './MailBridgeDialogs'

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
  const saveToDocs = useSaveMailAttachmentToDocs()
  const [spaceId, setSpaceId] = useState('')
  const [parentPageId, setParentPageId] = useState<string | undefined>(undefined)
  const [title, setTitle] = useState('')

  useEffect(() => {
    if (!target) return
    setTitle(target.filename)
  }, [target])

  return (
    <MailBridgeActionDialog
      buildVariables={(confirmSharedSpace) => (address && target && spaceId ? {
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
      } : null)}
      confirmBody={t('attachments.confirmSharedSpaceBody')}
      confirmCode="CONFIRM_SHARED_SPACE_REQUIRED"
      confirmLabel={t('attachments.confirmSharedSpaceAction')}
      confirmTitle={t('attachments.confirmSharedSpaceTitle')}
      errorFallback={t('attachments.saveToDocsFailed')}
      mutation={saveToDocs}
      onClose={onClose}
      open={Boolean(target)}
      pendingLabel={t('attachments.savingToDocs')}
      resetKey={target}
      submitDisabled={!spaceId}
      submitLabel={t('attachments.saveToDocs')}
      title={t('attachments.saveToDocs')}
      toastFor={(result) => ({
        actionLabel: t('attachments.openInDocs'),
        body: result.title,
        path: `/knowledge-base/spaces/${result.spaceId}`,
        title: t('attachments.savedToDocsTitle'),
      })}
    >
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
        <input className="admin-input" onChange={(event) => setTitle(event.target.value)} type="text" value={title} />
      </label>
    </MailBridgeActionDialog>
  )
}
