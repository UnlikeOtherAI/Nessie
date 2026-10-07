import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useCurrentOrganization,
  useUpdateOrganizationLogo,
} from '../../../facades/organization/hooks'
import { getInitials } from '../../../lib/avatar'
import { uploadAttachment, useAuthedObjectUrl } from '../../../lib/uploads'
import { CircleImageCropper } from '../../../components/shared/CircleImageCropper'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { FormError, FormSuccess } from '../../../components/shared/FormActions'
import { IdentityTile } from '../../../components/primitives/IdentityTile'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'

const ADMIN_ROLES = new Set(['owner', 'admin'])

export const LogoPanel = () => {
  const { t } = useTranslation('settings')
  const { token } = useAuthSession()
  const { data: organization, isLoading } = useCurrentOrganization()
  const updateLogo = useUpdateOrganizationLogo()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const logoUrl = useAuthedObjectUrl(organization?.logoAttachmentId ?? null, token)
  const canEdit = organization ? ADMIN_ROLES.has(organization.role) : false
  const busy = uploading || updateLogo.isPending

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(null)
    setNotice(null)
    setSelectedFile(file)
  }

  const handleSave = async (blob: Blob) => {
    setUploading(true)
    setError(null)
    setNotice(null)
    try {
      const file = new File([blob], 'logo.png', { type: 'image/png' })
      const attachment = await uploadAttachment(file, token)
      await updateLogo.mutateAsync(attachment.id)
      setSelectedFile(null)
      setNotice(t('organization.logoSaved'))
    } catch (saveError) {
      setError(formErrorMessage(saveError, t('organization.logoSaveFailed')))
    } finally {
      setUploading(false)
    }
  }

  const handleRemove = () => {
    setError(null)
    setNotice(null)
    updateLogo.mutate(null, {
      onError: (removeError) =>
        setError(formErrorMessage(removeError, t('organization.logoRemoveFailed'))),
      onSuccess: () => setNotice(t('organization.logoRemoved')),
    })
  }

  if (isLoading || !organization) {
    return (
      <SettingsGroup title={t('organization.logo')}>
        <SettingsRow title={t('organization.logo')}><div className="text-sm text-[color:var(--tx2)]">{t('common.loading')}</div></SettingsRow>
      </SettingsGroup>
    )
  }

  return (
    <SettingsGroup
      description={t('organization.logoDescription', { organization: organization.name })}
      title={t('organization.logo')}
    >
      <SettingsRow title={t('organization.companyLogo')}>
        <div className="flex w-full flex-wrap items-center gap-4">
        <IdentityTile
          background="var(--accent-soft)"
          border
          color="var(--accent)"
          fallback={{ kind: 'initials', text: getInitials(organization.name) }}
          imageUrl={logoUrl ?? null}
          label={t('organization.companyLogo')}
          size={96}
        />

        <div className="min-w-0 flex-1">
        {canEdit ? (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <button
                className="admin-button admin-button-primary"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                type="button"
              >
                {organization.logoAttachmentId ? t('organization.replaceLogo') : t('organization.uploadLogo')}
              </button>
              {organization.logoAttachmentId && (
                <button
                  className="admin-button admin-button-secondary"
                  disabled={busy}
                  onClick={handleRemove}
                  type="button"
                >
                  {t('organization.removeLogo')}
                </button>
              )}
            </div>
            <div className="text-xs text-[color:var(--tx3)]">{t('organization.logoFileHint')}</div>
            <input
              accept="image/*"
              className="hidden"
              onChange={handleFileChange}
              ref={inputRef}
              type="file"
            />
          </div>
        ) : (
          <div className="text-sm text-[color:var(--tx3)]">
            {t('organization.logoPermission')}
          </div>
        )}
        <FormError className="mt-2">{error}</FormError>
        {!error ? <FormSuccess className="mt-2">{notice}</FormSuccess> : null}
        </div>
      </div>
      </SettingsRow>

      {selectedFile && (
        <CircleImageCropper
          busy={busy}
          description={t('organization.logoCropDescription')}
          file={selectedFile}
          onCancel={() => setSelectedFile(null)}
          onSave={handleSave}
          saveLabel={t('organization.saveLogo')}
          shape="rounded"
          title={t('organization.editLogo')}
        />
      )}
    </SettingsGroup>
  )
}
