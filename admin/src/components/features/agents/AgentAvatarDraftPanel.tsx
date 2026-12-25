import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { uploadAttachment } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { AvatarUploadPanel } from '../../shared/AvatarUploadPanel'

type AgentAvatarDraftPanelProps = {
  avatarAttachmentId: string | undefined
  /** The row alone, inside a group the page already draws. */
  inGroup?: boolean
  name: string
  onAvatarAttachmentChange: (attachmentId: string | undefined) => void
  role: string
}

/** Upload before creation so the ordinary create route can publish the image atomically. */
export function useDraftAvatar(onAvatarAttachmentChange: AgentAvatarDraftPanelProps['onAvatarAttachmentChange']) {
  const { t } = useTranslation('agents')
  const { token } = useAuthSession()
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)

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
      setError(uploadError instanceof Error ? uploadError.message : t('avatar.uploadFailed'))
      throw uploadError
    } finally {
      setUploading(false)
    }
  }

  return { t, token, error, uploading, handleSave }
}

export const AgentAvatarDraftPanel = ({
  avatarAttachmentId,
  inGroup,
  name,
  onAvatarAttachmentChange,
  role,
}: AgentAvatarDraftPanelProps) => {
  const { t, token, error, uploading, handleSave } = useDraftAvatar(onAvatarAttachmentChange)
  const draftAgent = { avatarAttachmentId, id: 'new-agent', name, role }
  return (
    <AvatarUploadPanel
      busy={uploading}
      cropperDescription={t('avatar.cropDescription')}
      cropperTitle={t('avatar.editTitle')}
      error={error}
      hasCustom={Boolean(avatarAttachmentId)}
      hint={t('avatar.draftHint')}
      inGroup={inGroup}
      preview={
        <AgentAvatar
          agent={draftAgent}
          className="border border-[color:var(--sep)]"
          size="lg"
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
