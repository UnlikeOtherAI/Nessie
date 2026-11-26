import { useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { DEFAULT_SIGNATURE_DESIGN, hasSignatureContent, normalizeSignatureTokens, SignatureDesignSchema,
  SIGNATURE_PICTURE_UPLOAD_MAX_KB,
  type SignatureOverview, type UpdateSignatureTemplateBody } from '@nessie/schemas'

import { useSignatureOverview, useSignatureValues, useUpdateSignatureTemplate } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Switch } from '../../primitives/Switch'
import { FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { EMAIL_ADDRESSES_PATH } from '../email-addresses/email-address-paths'
import { SignatureDesignControls } from './SignatureDesignControls'
import { SignatureDesignGallery } from './SignatureDesignGallery'
import { SignatureFieldsManager } from './SignatureFieldsManager'
import { SignaturePreview } from './SignaturePreview'
import { sampleIdentity } from './signature-preview'
import { SignatureTemplateEditor } from './SignatureTemplateEditor'

const SignatureForm = ({ overview }: { overview: SignatureOverview }) => {
  const { t } = useTranslation('emailSignatures')
  const { me } = useAuthSession()
  const navigate = useOpenRoute()
  const save = useUpdateSignatureTemplate()
  const myValues = useSignatureValues(me?.user.id ?? null)
  const [draft, setDraft] = useState<Partial<UpdateSignatureTemplateBody>>({})
  const [changingDesign, setChangingDesign] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [uploads, setUploads] = useState(0)
  const stored = overview.template
  const bodyMarkdown = draft.bodyMarkdown ?? stored.bodyMarkdown
  const newDesign = stored.updatedAt === null && bodyMarkdown.trim() ? DEFAULT_SIGNATURE_DESIGN : null
  const design = draft.design ?? stored.design ?? newDesign
  const applyToAll = draft.applyToAll ?? stored.applyToAll
  const dirty = bodyMarkdown !== stored.bodyMarkdown || JSON.stringify(design) !== JSON.stringify(stored.design)
    || applyToAll !== stored.applyToAll
  const disabled = !overview.canManage || save.isPending
  const configured = hasSignatureContent({ bodyMarkdown, design })
  const showGallery = overview.canManage && (!configured || changingDesign)
  const applyLabel = t('design.useOnEveryAddress')

  return (
    <div className="grid min-w-0 gap-6">
      <Section title={t('panel.title')} actions={overview.canManage && configured ? (
        <button className="admin-button admin-button-secondary" aria-expanded={showGallery} disabled={disabled}
          onClick={() => setChangingDesign(!changingDesign)} type="button">{t('design.change')}</button>
      ) : undefined}>
        {showGallery ? <fieldset className="grid min-w-0 gap-2">
          <legend className="form-field-label">{t('design.start')}</legend>
          <SignatureDesignGallery disabled={disabled} onChoose={(choice, sample) => {
            setDraft((current) => ({ ...current,
              bodyMarkdown: configured || bodyMarkdown.trim() ? bodyMarkdown : sample,
              design: { ...(current.design ?? design ?? DEFAULT_SIGNATURE_DESIGN), ...choice } }))
            setChangingDesign(false)
          }} />
        </fieldset> : null}
        {/* Tiptap emits a Markdown update when its editable flag changes. Keep that flag tied to permission. */}
        <div inert={save.isPending}>
          <SignatureTemplateEditor disabled={!overview.canManage} fields={overview.fields} value={bodyMarkdown}
            onChange={(markdown) => setDraft((current) => ({ ...current, bodyMarkdown: markdown }))} />
        </div>
        <SignatureDesignControls design={design ?? DEFAULT_SIGNATURE_DESIGN} disabled={disabled}
          onUpload={(uploading) => setUploads((count) => count + (uploading ? 1 : -1))}
          onChange={(change) => setDraft((current) => ({ ...current,
            design: { ...(current.design ?? design ?? DEFAULT_SIGNATURE_DESIGN), ...change } }))} />
      </Section>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--sep)] pt-4">
        <div className="flex items-center justify-between gap-3">
          <span className="form-field-label">{applyLabel}</span>
          <Switch checked={applyToAll} disabled={disabled} label={applyLabel}
            onChange={(checked) => setDraft((current) => ({ ...current, applyToAll: checked }))} />
        </div>
        {overview.coverage ? (
          <button className="text-start text-sm text-[color:var(--lnk)] hover:underline" type="button"
            onClick={() => void navigate(EMAIL_ADDRESSES_PATH)}>
            {t('design.coverage', overview.coverage)}
          </button>
        ) : overview.canManage ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('design.coverageUnavailable')}</p>
        ) : null}
      </div>
      <Section title={t('panel.previewTitle')}>
        <SignaturePreview bodyMarkdown={bodyMarkdown} design={design} images={overview.images} previewWidths
          identity={sampleIdentity(bodyMarkdown, overview.fields, {
            fullName: me?.auth.providerType === 'uoa' ? '' : me?.user.displayName ?? '',
            email: me?.user.email ?? '', values: myValues.data?.values ?? {},
          }, { fullName: t('fields.builtin.fullName'), email: t('fields.builtin.email') })} />
      </Section>
      {overview.canManage ? <div className="grid gap-2">
        <FormError>{saveError}</FormError>
        <div className="flex flex-wrap items-center gap-3">
          <button className="admin-button admin-button-primary" type="button"
            disabled={!dirty || disabled || uploads > 0}
            onClick={() => {
              setSaveError(null)
              if (!SignatureDesignSchema.nullable().safeParse(design).success) {
                setSaveError(t('design.invalid'))
                return
              }
              save.mutate({ applyToAll, design, bodyMarkdown: normalizeSignatureTokens(bodyMarkdown) }, {
                onError: (cause) => setSaveError(
                  cause instanceof ApiClientError && cause.code === 'SIGNATURE_PICTURE_TOO_LARGE'
                    ? t('design.pictureTooLarge', { max: SIGNATURE_PICTURE_UPLOAD_MAX_KB })
                    : formErrorMessage(cause, t('panel.saveError')),
                ),
                onSuccess: () => setDraft({}),
              })
            }}>
            {save.isPending ? t('panel.saving') : t('panel.save')}
          </button>
          {dirty ? <button className="admin-button admin-button-secondary" type="button"
            disabled={disabled || uploads > 0}
            onClick={() => { setDraft({}); setSaveError(null) }}>{t('panel.discard')}</button> : null}
        </div>
      </div> : null}
      {overview.canManage ? <SignatureFieldsManager fields={overview.fields} /> : null}
    </div>
  )
}

/** The single company signature and the address default are saved together. */
export const CompanySignaturePanel = () => {
  const { t } = useTranslation('emailSignatures')
  const overview = useSignatureOverview()
  return <QueryState errorLabel={t('panel.loadError')} loadingLabel={t('panel.loading')} query={overview}>
    {() => overview.data ? <SignatureForm overview={overview.data} /> : null}
  </QueryState>
}
