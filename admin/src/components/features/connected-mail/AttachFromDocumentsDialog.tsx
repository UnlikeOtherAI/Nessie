import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormDialog } from '../../shared/FormDialog'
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
    if (open) setSelectedDoc(null)
  }, [open])

  const duplicate = selectedDoc ? existingDocumentIds.has(selectedDoc.id) : false

  return (
    <FormDialog
      cancelLabel={t('compose.cancel')}
      largeClose={false}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        if (!selectedDoc || duplicate) return
        onAttach(selectedDoc)
        onClose()
      }}
      open={open}
      submitDisabled={!selectedDoc || duplicate}
      submitLabel={t('compose.attachDocumentButton')}
      title={t('compose.attachFromDocuments')}
    >
      <div className="grid gap-3">
        <KnowledgeDocumentPicker
          label={t('compose.selectDocument')}
          mode="file"
          onSelect={(selection) => {
            setSpaceId(selection.spaceId)
            setSelectedDoc(selection.page ? {
              id: selection.page.id,
              spaceId: selection.spaceId,
              title: selection.page.title || t('compose.untitledDocument'),
            } : null)
          }}
          selectedId={selectedDoc?.id}
          selectedSpaceId={spaceId || undefined}
          spaceLabel={t('attachments.selectSpace')}
        />
        {duplicate ? (
          <p className="text-xs text-[color:var(--tx3)]">{t('compose.documentAlreadyAttached')}</p>
        ) : null}
      </div>
    </FormDialog>
  )
}
