import { Button } from '../../../components/primitives/Button'
import { Skeleton } from '../../../components/primitives/Skeleton'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useCurrentOrganization,
  useUpdateOrganizationLogo,
} from '../../../facades/organization/hooks'
import { getInitials } from '../../../lib/avatar'
import { uploadAttachment } from '../../../lib/uploads'
import { useAuthedObjectUrl } from '../../../hooks/useAuthedFile'
import { CircleImageCropper } from '../../../components/shared/CircleImageCropper'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { FormError, FormSuccess } from '../../../components/shared/FormActions'
import { IdentityTile } from '../../../components/primitives/IdentityTile'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { SettingsGroup, SettingsMediaRow, SettingsRow } from '../../../components/shared/SettingsRows'

const ADMIN_ROLES = new Set(['owner', 'admin'])

export function useOrganizationLogo() {
  const { t } = useTranslation('settings')
  const { token } = useAuthSession()
  const { data: organization, isLoading } = useCurrentOrganization()
  const updateLogo = useUpdateOrganizationLogo()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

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
      throw saveError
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

  return { t, token, organization, isLoading, inputRef, selectedFile, setSelectedFile, handleFileChange,
    handleSave, handleRemove, error, notice, canEdit, busy }
}

export const LogoPanel = () => {
  const { t, token, organization, isLoading, inputRef, selectedFile, setSelectedFile, handleFileChange,
    handleSave, handleRemove, error, notice, canEdit, busy } = useOrganizationLogo()
  const logoUrl = useAuthedObjectUrl(organization?.logoAttachmentId ?? null, token)
  if (isLoading || !organization) {
    return (
      <SettingsGroup title={t('organization.logo')}>
        <SettingsRow title={t('organization.logo')}>
          <Skeleton label={t('common.loading')} variant="list" count={1} />
        </SettingsRow>
      </SettingsGroup>
    )
  }

  return (
    <SettingsGroup
      description={t('organization.logoDescription', { organization: organization.name })}
      title={t('organization.logo')}
    >
      <SettingsMediaRow
        actions={canEdit ? (
          <>
            <Button disabled={busy} onClick={() => inputRef.current?.click()}>
              {organization.logoAttachmentId ? t('organization.replaceLogo') : t('organization.uploadLogo')}
            </Button>
            {organization.logoAttachmentId && (
              <Button className="admin-button-danger" disabled={busy} onClick={handleRemove}>
                {t('organization.removeLogo')}
              </Button>
            )}
            <input
              accept="image/*"
              className="hidden"
              onChange={handleFileChange}
              ref={inputRef}
              type="file"
            />
          </>
        ) : undefined}
        description={canEdit ? t('organization.logoFileHint') : t('organization.logoPermission')}
        media={(
          <IdentityTile
            background="var(--accent-soft)"
            border
            color="var(--accent)"
            fallback={{ kind: 'initials', text: getInitials(organization.name) }}
            imageUrl={logoUrl ?? null}
            label={t('organization.companyLogo')}
            size={56}
          />
        )}
        title={t('organization.companyLogo')}
      >
        <FormError className="mt-1">{error}</FormError>
        {!error ? <FormSuccess className="mt-1">{notice}</FormSuccess> : null}
      </SettingsMediaRow>

      {selectedFile && (
        <CircleImageCropper
          busy={busy}
          description={t('organization.logoCropDescription')}
          file={selectedFile}
          onCancel={() => setSelectedFile(null)}
          onSave={blob => handleSave(blob).catch(() => undefined)}
          saveLabel={t('organization.saveLogo')}
          shape="rounded"
          title={t('organization.editLogo')}
        />
      )}
    </SettingsGroup>
  )
}
