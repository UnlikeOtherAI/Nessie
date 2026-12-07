import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { KnowledgeDocumentPicker } from '../knowledge/KnowledgeDocumentPicker'

export type AttachedNessieDocument = {
  id: string
  spaceId: string
  title: string
}

export const AttachFromDocumentsDialog = ({
  existingDocumentIds,
  onAttach,
  onClose,
  open,
}: {
  existingDocumentIds: ReadonlySet<string>
  onAttach: (doc: AttachedNessieDocument) => void
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('mailConnections')
  const [spaceId, setSpaceId] = useState('')
  const [selectedDoc, setSelectedDoc] = useState<AttachedNessieDocument | null>(null)

  useEffect(() => {
    if (!open) return
    setSelectedDoc(null)
  }, [open])

  const duplicate = selectedDoc ? existingDocumentIds.has(selectedDoc.id) : false

  return (
    <Dialog
      footer={(
        <>
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('compose.cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={!selectedDoc || duplicate}
            onClick={() => {
              if (!selectedDoc || duplicate) return
              onAttach(selectedDoc)
              onClose()
            }}
            type="button"
          >
            {t('compose.attachDocumentButton')}
          </button>
        </>
      )}
      onClose={onClose}
      open={open}
      title={t('compose.attachFromDocuments')}
    >
      <div className="grid gap-3">
        <KnowledgeDocumentPicker
          label={t('compose.selectDocument')}
          mode="file"
          onSelect={(selection) => {
            setSpaceId(selection.spaceId)
            if (selection.page) {
              setSelectedDoc({
                id: selection.page.id,
                spaceId: selection.spaceId,
                title: selection.page.title || t('compose.untitledDocument'),
              })
            } else {
              setSelectedDoc(null)
            }
          }}
          selectedId={selectedDoc?.id}
          selectedSpaceId={spaceId || undefined}
          spaceLabel={t('attachments.selectSpace')}
        />
        {duplicate ? (
          <p className="text-xs text-[color:var(--tx3)]">{t('compose.documentAlreadyAttached')}</p>
        ) : null}
      </div>
    </Dialog>
  )
}
