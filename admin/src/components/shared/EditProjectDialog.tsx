import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useUpdateProject } from '../../facades/projects/hooks'
import { uploadAttachment } from '../../lib/uploads'
import type { ProjectRecord } from '../../lib/api-client'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { ProjectAvatar } from '../primitives/ProjectAvatar'
import { AvatarUploadPanel } from './AvatarUploadPanel'
import { Dialog } from './Dialog'
import { EmojiPickerPanel } from './EmojiPickerPanel'

type EditProjectDialogProps = {
  onClose: () => void
  open: boolean
  project: ProjectRecord
}

export const EditProjectDialog = ({ onClose, open, project }: EditProjectDialogProps) => {
  const { t } = useTranslation('projects')
  const { t: tCommon } = useTranslation('common')
  const { token } = useAuthSession()
  const nameInputRef = useRef<HTMLInputElement>(null)
  const updateProject = useUpdateProject()
  const [name, setName] = useState(project.name)
  const [description, setDescription] = useState(project.description ?? '')
  const [avatarEmoji, setAvatarEmoji] = useState<string | null>(project.avatarEmoji)
  const [avatarAttachmentId, setAvatarAttachmentId] = useState<string | null>(project.avatarAttachmentId)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Focus is the Dialog's job now (`initialFocusRef`), which narrows one case:
  // this effect used to end with `nameInputRef.current?.focus()`, so swapping the
  // dialog to a different project WHILE MOUNTED re-focused the Name field.
  // `useModalA11y` focuses on open only. Both call sites gate on a target being
  // set and close between projects, so the swap-in-place path is unreachable
  // today — recorded rather than reinstated, because reinstating it would mean
  // focusing from outside the shell that owns focus.
  // Reseeding the fields when
  // the dialog opens on a different project is still this component's.
  useEffect(() => {
    if (!open) return
    setName(project.name)
    setDescription(project.description ?? '')
    setAvatarEmoji(project.avatarEmoji)
    setAvatarAttachmentId(project.avatarAttachmentId)
    setEmojiPickerOpen(false)
    setError(null)
  }, [open, project])

  const handleClose = () => {
    setEmojiPickerOpen(false)
    onClose()
  }

  const busy = uploading || updateProject.isPending
  const trimmedName = name.trim()
  const trimmedDescription = description.trim()
  const changed = trimmedName !== project.name
    || trimmedDescription !== (project.description ?? '')
    || avatarEmoji !== project.avatarEmoji
    || avatarAttachmentId !== project.avatarAttachmentId

  const handlePhotoSave = async (blob: Blob) => {
    setError(null)
    setUploading(true)
    try {
      const attachment = await uploadAttachment(
        new File([blob], 'project-avatar.png', { type: 'image/png' }),
        token,
      )
      setAvatarAttachmentId(attachment.id)
      setAvatarEmoji(null)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t('editDialog.uploadFailed'))
      throw saveError
    } finally {
      setUploading(false)
    }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!trimmedName || !changed) return

    setError(null)
    try {
      await updateProject.mutateAsync({
        avatarAttachmentId,
        avatarEmoji,
        description: trimmedDescription || null,
        name: trimmedName,
        projectId: project.id,
      })
      handleClose()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t('editDialog.saveFailed'))
    }
  }

  return (
    // The shell's default `md` geometry IS this dialog's shipped geometry: its
    // panel carried `w-full max-w-xl`, but `.create-channel-panel` (max-width
    // 440px, width calc(100% - 32px)) is unlayered CSS in styles.css while the
    // Tailwind utilities live in `@layer utilities`, and unlayered declarations
    // win over layered ones. Both utilities were inert; the panel rendered at
    // 440px, which is exactly `size="md"`.
    <Dialog
      initialFocusRef={nameInputRef}
      onClose={handleClose}
      open={open}
      title={t('editDialog.title')}
    >
      <form className="grid gap-5" onSubmit={handleSubmit}>
        <div className="grid gap-1.5">
          <label className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]" htmlFor="edit-project-name">
            {t('editDialog.name')}
          </label>
          <input
            ref={nameInputRef}
            autoComplete="off"
            className="admin-input"
            id="edit-project-name"
            onChange={(event) => setName(event.target.value)}
            value={name}
          />
        </div>

        <div className="grid gap-1.5">
          <label className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]" htmlFor="edit-project-description">
            {t('editDialog.description')}
          </label>
          <textarea
            className="admin-input"
            id="edit-project-description"
            maxLength={500}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t('editDialog.descriptionPlaceholder')}
            rows={2}
            value={description}
          />
          <div className="text-xs text-[color:var(--tx3)]">
            {t('editDialog.descriptionHint')}
          </div>
        </div>

        <div className="grid gap-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--main)] p-4">
          <div className="flex items-center gap-3">
            <ProjectAvatar
              avatarAttachmentId={avatarAttachmentId}
              avatarEmoji={avatarEmoji}
              className="border border-[color:var(--sep)]"
              size={64}
              token={token}
            />
            <div>
              <div className="text-sm font-semibold text-[color:var(--tx)]">{t('editDialog.picture')}</div>
              <div className="text-sm text-[color:var(--tx2)]">{t('editDialog.pictureHint')}</div>
            </div>
          </div>

          <div className="relative flex flex-wrap gap-2">
            <button
              className="admin-button admin-button-secondary"
              disabled={busy}
              onClick={() => setEmojiPickerOpen((value) => !value)}
              type="button"
            >
              {avatarEmoji ? t('editDialog.changeEmoji') : t('editDialog.chooseEmoji')}
            </button>
            {avatarEmoji ? (
              <button
                className="admin-button admin-button-secondary"
                disabled={busy}
                onClick={() => setAvatarEmoji(null)}
                type="button"
              >
                {t('editDialog.removeEmoji')}
              </button>
            ) : null}
            {emojiPickerOpen ? (
              <div className="absolute left-0 top-full z-20 mt-2 w-[min(360px,calc(100vw-4rem))] shadow-xl">
                <EmojiPickerPanel
                  onSelect={(emoji) => {
                    setAvatarEmoji(emoji)
                    setAvatarAttachmentId(null)
                    setEmojiPickerOpen(false)
                  }}
                />
              </div>
            ) : null}
          </div>

          <AvatarUploadPanel
            busy={busy}
            cropperDescription={t('editDialog.cropperDescription')}
            cropperTitle={t('editDialog.cropperTitle')}
            error={error}
            hasCustom={Boolean(avatarAttachmentId)}
            helperText={t('editDialog.fileHint')}
            hint={t('editDialog.photoHint')}
            onRemove={() => setAvatarAttachmentId(null)}
            onSave={handlePhotoSave}
            preview={<span className="hidden" aria-hidden="true" />}
            replaceLabel={t('editDialog.replacePhoto')}
            saveLabel={t('editDialog.usePhoto')}
            title={t('editDialog.photo')}
            uploadLabel={t('editDialog.uploadPhoto')}
          />
        </div>

        {error ? <div className="text-sm text-[color:var(--danger-text)]">{error}</div> : null}

        <div className="flex justify-end gap-2 pt-1">
          <button className="admin-button admin-button-secondary" onClick={handleClose} type="button">
            {tCommon('cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={!trimmedName || !changed || busy} type="submit">
            {t('editDialog.saveChanges')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
