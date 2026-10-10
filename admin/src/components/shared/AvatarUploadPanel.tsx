import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleImageCropper } from './CircleImageCropper'
import { ConfirmDialog } from './ConfirmDialog'
import { SettingsGroup, SettingsMediaRow } from './SettingsRows'

type AvatarUploadPanelProps = {
  busy: boolean
  confirmationBody?: string
  confirmationTitle?: string
  cropperDescription: string
  cropperTitle: string
  error: string | null
  hasCustom: boolean
  helperText?: string
  hint: string
  /** The row alone, for a page whose own group already frames it. */
  inGroup?: boolean
  onRemove: () => void
  onSave: (blob: Blob) => Promise<void>
  preview: ReactNode
  removeLabel?: string
  replaceLabel?: string
  saveLabel: string
  title: string
  uploadLabel?: string
}

export const AvatarUploadPanel = ({
  busy,
  cropperDescription,
  cropperTitle,
  confirmationBody,
  confirmationTitle,
  error,
  hasCustom,
  helperText,
  hint,
  inGroup = false,
  onRemove,
  onSave,
  preview,
  removeLabel,
  replaceLabel,
  saveLabel,
  title,
  uploadLabel,
}: AvatarUploadPanelProps) => {
  const { t } = useTranslation('common')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [confirmingRemove, setConfirmingRemove] = useState(false)

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setSelectedFile(file)
  }

  const handleSave = async (blob: Blob) => {
    await onSave(blob)
    setSelectedFile(null)
  }

  const row = (
    <SettingsMediaRow
      actions={(
        <>
          <button
            className="admin-button admin-button-secondary"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            type="button"
          >
            {hasCustom ? (replaceLabel ?? t('avatarUpload.replacePhoto')) : (uploadLabel ?? t('avatarUpload.uploadPhoto'))}
          </button>
          {hasCustom ? (
            <button
              className="admin-button admin-button-secondary admin-button-danger"
              disabled={busy}
              onClick={() => setConfirmingRemove(true)}
              type="button"
            >
              {removeLabel ?? t('avatarUpload.remove')}
            </button>
          ) : null}
          <input
            accept="image/*"
            className="hidden"
            onChange={handleFileChange}
            ref={inputRef}
            type="file"
          />
        </>
      )}
      description={helperText ?? t('avatarUpload.fileHint')}
      media={preview}
      title={inGroup ? title : t('avatarUpload.currentPhoto')}
    >
      {error ? <div className="mt-1 text-sm text-[color:var(--danger-text)]" role="alert">{error}</div> : null}
    </SettingsMediaRow>
  )

  return (
    <>
      {inGroup ? row : <SettingsGroup description={hint} title={title}>{row}</SettingsGroup>}
      {selectedFile ? (
        <CircleImageCropper
          busy={busy}
          description={cropperDescription}
          file={selectedFile}
          onCancel={() => setSelectedFile(null)}
          onSave={handleSave}
          saveLabel={saveLabel}
          shape="rounded"
          title={cropperTitle}
        />
      ) : null}

      <ConfirmDialog
        body={confirmationBody ?? t('avatarUpload.removeBody')}
        confirmLabel={removeLabel ?? t('avatarUpload.remove')}
        destructive
        onCancel={() => setConfirmingRemove(false)}
        onConfirm={() => {
          setConfirmingRemove(false)
          onRemove()
        }}
        open={confirmingRemove}
        pending={busy}
        title={confirmationTitle ?? t('avatarUpload.removeTitle')}
      />
    </>
  )
}
