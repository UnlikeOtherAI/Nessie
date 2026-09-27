import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { uploadAttachment } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { AvatarUploadPanel } from '../../shared/AvatarUploadPanel'

type AgentAvatarDraftPanelProps = {
  avatarAttachmentId: string | undefined
  name: string
  onAvatarAttachmentChange: (attachmentId: string | undefined) => void
  role: string
}

/** Upload before creation so the ordinary create route can publish the image atomically. */
export const AgentAvatarDraftPanel = ({
  avatarAttachmentId,
  name,
  onAvatarAttachmentChange,
  role,
}: AgentAvatarDraftPanelProps) => {
  const { t } = useTranslation('agents')
  const { token } = useAuthSession()
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const draftAgent = { avatarAttachmentId, id: 'new-agent', name, role }

  const handleSave = async (blob: Blob) => {
    setError(null)
    setUploading(true)
    try {
      const attachment = await uploadAttachment(
        new File([blob], 'agent-avatar.png', { type: 'image/png' }),
        token,
      )
      onAvatarAttachmentChange(attachment.id)
    } catch (uploadError) {
      setError(formErrorMessage(uploadError, t('avatar.uploadFailed')))
      throw uploadError
    } finally {
      setUploading(false)
    }
  }

  return (
    <AvatarUploadPanel
      busy={uploading}
      cropperDescription={t('avatar.cropDescription')}
      cropperTitle={t('avatar.editTitle')}
      error={error}
      hasCustom={Boolean(avatarAttachmentId)}
      hint={t('avatar.draftHint')}
      preview={
        <AgentAvatar
          agent={draftAgent}
          className="border border-[color:var(--sep)]"
          size="xl"
          token={token}
        />
      }
      replaceLabel={t('avatar.replace')}
      saveLabel={t('avatar.useAvatar')}
      title={t('avatar.title')}
      uploadLabel={t('avatar.uploadAvatar')}
      onRemove={() => onAvatarAttachmentChange(undefined)}
      onSave={handleSave}
    />
  )
}
