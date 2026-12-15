import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { EMAIL_MEDIA_LIMITS, EMAIL_PICTURE_MIMES, SIGNATURE_PICTURE_UPLOAD_MAX_BYTES,
  SIGNATURE_PICTURE_UPLOAD_MAX_KB, type SignatureDesign } from '@nessie/schemas'

import { uploadAttachment } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Switch } from '../../primitives/Switch'
import { ColourField } from '../../shared/ColourField'
import { FormError } from '../../shared/FormActions'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'

const PictureField = ({ children, disabled, label, onChange, onUpload, present }: {
  children?: ReactNode; disabled: boolean; label: string; onChange: (id: string | null) => void;
  onUpload: (uploading: boolean) => void; present: boolean
}) => {
  const { t } = useTranslation('emailSignatures')
  const { token } = useAuthSession()
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const upload = async (file: File) => {
    setUploadError(null)
    if (file.size > SIGNATURE_PICTURE_UPLOAD_MAX_BYTES) {
      setUploadError(t('design.pictureTooLarge', { max: SIGNATURE_PICTURE_UPLOAD_MAX_KB }))
      return
    }
    setUploading(true)
    onUpload(true)
    try {
      const result = await uploadAttachment(file, token)
      onChange(result.id)
    } catch {
      setUploadError(t('design.uploadError'))
    } finally {
      setUploading(false)
      onUpload(false)
    }
  }
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <input accept={EMAIL_PICTURE_MIMES.join(',')} aria-label={label} className="hidden"
          disabled={disabled || uploading} onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void upload(file)
          }} ref={input} type="file" />
        <button className="admin-button admin-button-secondary" disabled={disabled || uploading}
          onClick={() => input.current?.click()} type="button">
          {uploading ? t('design.uploading') : present ? t('design.replacePicture', { picture: label })
            : t('design.uploadPicture', { picture: label })}
        </button>
        {present ? <button className="admin-button admin-button-secondary" disabled={disabled || uploading}
          onClick={() => onChange(null)} type="button">{t('design.removePicture', { picture: label })}</button> : null}
      </div>
      {uploadError ? <FormError>{uploadError}</FormError> : null}
      {children}
    </div>
  )
}

export const SignatureDesignControls = ({ design, disabled, onChange, onUpload }: {
  design: SignatureDesign; disabled: boolean; onChange: (change: Partial<SignatureDesign>) => void;
  onUpload: (uploading: boolean) => void
}) => {
  const { t } = useTranslation('emailSignatures')
  const { logo, banner } = design
  const dividerLabel = t('design.divider')
  const accentLabel = t('design.accent')
  return (
    <div className="grid min-w-0 gap-4">
      <FormField label={t('design.layout')}>
        <Select disabled={disabled} value={design.layout}
          onChange={(event) => onChange({ layout: event.target.value as SignatureDesign['layout'] })}>
          <option value="stacked">{t('design.stacked')}</option>
          <option value="sideBySide">{t('design.sideBySide')}</option>
        </Select>
      </FormField>
      <div className="grid content-start gap-2">
        <div className="flex items-center justify-between gap-3">
          <span className="form-field-label">{accentLabel}</span>
          <Switch checked={design.accentColor !== null} disabled={disabled} label={accentLabel}
            onChange={(checked) => onChange({ accentColor: checked ? '#285d9a' : null })} />
        </div>
        {design.accentColor ? <ColourField disabled={disabled} label={accentLabel} value={design.accentColor}
          onChange={(accentColor) => onChange({ accentColor })} /> : null}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="form-field-label">{dividerLabel}</span>
        <Switch checked={design.divider} disabled={disabled} label={dividerLabel}
          onChange={(divider) => onChange({ divider })} />
      </div>
      <PictureField disabled={disabled} label={t('design.logo')} present={Boolean(logo)} onUpload={onUpload}
        onChange={(id) => onChange({ logo: id ? { width: 120, link: null, ...logo, attachmentId: id } : null })}>
        {logo ? <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <FormField label={t('design.logoWidth')}>
            <Input disabled={disabled} min={24} max={300} step={1} type="number" value={logo.width}
              onChange={(event) => onChange({ logo: { ...logo, width: event.target.valueAsNumber || 0 } })} />
          </FormField>
          <FormField label={t('design.logoLink')}>
            <Input disabled={disabled} type="url" value={logo.link ?? ''} maxLength={EMAIL_MEDIA_LIMITS.linkCharacters}
              onChange={(event) => onChange({ logo: { ...logo, link: event.target.value || null } })} />
          </FormField>
        </div> : null}
      </PictureField>
      <PictureField disabled={disabled} label={t('design.banner')} present={Boolean(banner)} onUpload={onUpload}
        onChange={(id) => onChange({
          banner: id ? { description: '', link: null, ...banner, attachmentId: id } : null,
        })}>
        {banner ? <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <FormField label={t('design.bannerLink')}>
            <Input disabled={disabled} type="url" value={banner.link ?? ''}
              maxLength={EMAIL_MEDIA_LIMITS.linkCharacters}
              onChange={(event) => onChange({ banner: { ...banner, link: event.target.value || null } })} />
          </FormField>
          <FormField label={t('design.bannerDescription')}>
            <Input disabled={disabled} value={banner.description} maxLength={EMAIL_MEDIA_LIMITS.descriptionCharacters}
              onChange={(event) => onChange({ banner: { ...banner, description: event.target.value } })} />
          </FormField>
        </div> : null}
      </PictureField>
      <FormField label={t('design.smallPrint')}>
        <Textarea disabled={disabled} rows={2} maxLength={2000} value={design.smallPrint}
          onChange={(event) => onChange({ smallPrint: event.target.value })} />
      </FormField>
    </div>
  )
}
