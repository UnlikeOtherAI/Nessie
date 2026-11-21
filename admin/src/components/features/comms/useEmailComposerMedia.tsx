import { useTranslation } from 'react-i18next'
import {
  isEmailPictureMime, useCheckEmailMedia, useEmailLinkPreview, useEmailPictureUpload,
} from '../../../facades/email-media/hooks'
import { KnowledgeDocumentPicker } from '../knowledge/KnowledgeDocumentPicker'
import type { EmailComposerDocumentPickerProps, EmailComposerMedia } from '../../shared/email-composer/email-composer-media'

const EmailDocumentPicker = ({ disabled, kind, onSelect, selectedId }: EmailComposerDocumentPickerProps) => {
  const { t } = useTranslation('common')
  return <KnowledgeDocumentPicker disabled={disabled}
    label={kind === 'video' ? t('emailMedia.video') : kind === 'picture' ? t('emailMedia.picture') : t('emailMedia.document')}
    spaceLabel={t('emailMedia.documentSpace')}
    mode="any" onSelect={({ page }) => onSelect(page)} selectedId={selectedId}
    filterPage={(page) => {
      if (kind === 'document') return page.kind === 'document' || page.kind === 'file'
      if (page.kind !== 'file') return false
      return kind === 'picture' ? isEmailPictureMime(page.mime) : page.mime?.startsWith('video/') === true
    }} />
}

export const useEmailComposerMedia = (): EmailComposerMedia => {
  const check = useCheckEmailMedia()
  const uploadPicture = useEmailPictureUpload()
  const { mutateAsync: previewLink } = useEmailLinkPreview()
  return { check, DocumentPicker: EmailDocumentPicker, previewLink, uploadPicture }
}
