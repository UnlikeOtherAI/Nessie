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
import { SectionLabel } from '../../../components/primitives/SectionLabel'
import { Card } from '../../../components/shared/Card'
import { FormError, FormSuccess } from '../../../components/shared/FormActions'
import { IdentityTile } from '../../../components/primitives/IdentityTile'
import { formErrorMessage } from '../../../facades/forms/form-errors'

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
      <Card as="section">
        <SectionLabel>{t('organization.logo')}</SectionLabel>
        <div className="mt-2 text-sm text-[color:var(--tx2)]">{t('common.loading')}</div>
      </Card>
    )
  }

  return (
    <Card as="section">
      <SectionLabel>{t('organization.logo')}</SectionLabel>
      <div className="mt-2 text-sm text-[color:var(--tx2)]">
        {t('organization.logoDescription', { organization: organization.name })}
      </div>

      <div className="mt-4 flex items-center gap-5">
        <IdentityTile
          background="var(--accent-soft)"
          border
          color="var(--accent)"
          fallback={{ kind: 'initials', text: getInitials(organization.name) }}
          imageUrl={logoUrl ?? null}
          label={t('organization.companyLogo')}
          size={96}
        />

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
      </div>

      <FormError className="mt-3">{error}</FormError>
      {!error ? <FormSuccess className="mt-3">{notice}</FormSuccess> : null}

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
    </Card>
  )
}
