import { userDisplayLabel } from '../../../lib/user-display-label'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { UserAvatar } from '../../shared/UserAvatar'
import { AvatarUploadPanel } from '../../shared/AvatarUploadPanel'
import { useMyAvatar } from '../../../facades/auth/avatar'
import { useMyAvatarRevision } from '../../../facades/auth/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { formErrorMessage } from '../../../facades/forms/form-errors'

/**
 * The signed-in person's profile photo, saved through `useMyAvatar`: to
 * UnlikeOtherAI for a UOA session, which owns it, and as a local upload on a
 * deployment with no UOA.
 */

// Describe which image the person currently sees, so the resolution order the
// avatar actually uses is visible rather than guessed at.
export const useProfilePicture = () => {
  const { t } = useTranslation('settings')
  const { me, token } = useAuthSession()
  const revision = useMyAvatarRevision()
  const avatar = useMyAvatar()
  const [error, setError] = useState<string | null>(null)

  const { busy, managedByUoa } = avatar
  const hasCustom = Boolean(me?.user.avatarAttachmentId)
  const hasProvider = Boolean(me?.user.avatarUrl)

  const handleSave = async (blob: Blob) => {
    setError(null)
    try {
      await avatar.save(blob)
    } catch (saveError) {
      setError(formErrorMessage(saveError, t('avatar.saveFailed')))
      throw saveError
    }
  }

  const handleRemove = () => {
    setError(null)
    avatar.remove((removeError: unknown) =>
      setError(formErrorMessage(removeError, t('avatar.removeFailed'))))
  }

  const hint = managedByUoa ? t('avatar.uoaHint') : hasCustom ? t('avatar.customHint')
    : hasProvider ? t('avatar.providerHint') : t('avatar.initialsHint')
  // UOA resolves an image but does not tell us if it was uploaded or generated,
  // so Remove stays offered there.
  return { me, token, revision, t, busy, managedByUoa, hasCustom: managedByUoa || hasCustom,
    hint, handleSave, handleRemove, error }
}

export const AvatarPanel = () => {
  const { me, token, revision, t, busy, managedByUoa, hasCustom, hint, handleSave, handleRemove, error } =
    useProfilePicture()
  if (!me) return null
  return (
    <AvatarUploadPanel
      busy={busy}
      confirmationBody={t('avatar.removeConfirmation', { title: t('avatar.title').toLowerCase() })}
      confirmationTitle={t('avatar.removeConfirmationTitle')}
      cropperDescription={t('avatar.cropperDescription')}
      cropperTitle={t('avatar.editPhoto')}
      error={error}
      hasCustom={hasCustom}
      hint={hint}
      preview={
        <UserAvatar
          avatarAttachmentId={me.user.avatarAttachmentId}
          avatarUrl={me.user.avatarUrl}
          className="border border-[color:var(--sep)]"
          displayName={userDisplayLabel(me.user.displayName)}
          revision={revision}
          size={56}
          token={token}
          userId={me.user.id}
        />
      }
      saveLabel={t('avatar.savePhoto')}
      title={t('avatar.title')}
      helperText={t('avatar.fileHint')}
      removeLabel={t('avatar.remove')}
      // UnlikeOtherAI may be showing an image nobody uploaded, so the button cannot promise there is one to replace.
      replaceLabel={managedByUoa ? t('avatar.uploadPhoto') : t('avatar.replacePhoto')}
      uploadLabel={t('avatar.uploadPhoto')}
      onRemove={handleRemove}
      onSave={handleSave}
    />
  )
}
