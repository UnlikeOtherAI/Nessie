import { useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { DEFAULT_SIGNATURE_DESIGN, hasSignatureContent, NamedSignatureBodySchema,
  normalizeSignatureTokens, SIGNATURE_PICTURE_UPLOAD_MAX_KB, SignatureDesignSchema,
  type NamedSignature, type SignatureCatalog, type SignatureOverview, type UpdateSignatureTemplateBody } from '@nessie/schemas'

import { useDeleteNamedSignature, useSaveNamedSignature, useSignatureCatalog, useSignatureOverview, useUpdateSignatureTemplate } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Button } from '../../primitives/Button'
import { Switch } from '../../primitives/Switch'
import { ConfirmMutationDialog } from '../../shared/ConfirmMutationDialog'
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

export type EditorTarget = NamedSignature | { scope: NamedSignature['scope'] }

type FormProps = {
  overview: SignatureOverview; target?: EditorTarget; onSaved?: (id: string) => void
}

export const useSignatureForm = ({ overview, target, onSaved }: FormProps) => {
  const { t } = useTranslation('emailSignatures')
  const save = useUpdateSignatureTemplate()
  const saveNamed = useSaveNamedSignature()
  const [draftName, setDraftName] = useState<string>()
  const [draft, setDraft] = useState<Partial<UpdateSignatureTemplateBody>>({})
  const [changingDesign, setChangingDesign] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [uploads, setUploads] = useState(0)
  const existing = target && 'id' in target ? target : undefined
  const stored = existing ? { ...existing, applyToAll: false } : target
    ? { bodyMarkdown: '', design: null, applyToAll: false, updatedAt: null } : overview.template
  const name = draftName ?? existing?.name ?? ''
  const bodyMarkdown = draft.bodyMarkdown ?? stored.bodyMarkdown
  const newDesign = stored.updatedAt === null && bodyMarkdown.trim() ? DEFAULT_SIGNATURE_DESIGN : null
  const design = draft.design ?? stored.design ?? newDesign
  const applyToAll = draft.applyToAll ?? stored.applyToAll
  const dirty = normalizeSignatureTokens(bodyMarkdown) !== normalizeSignatureTokens(stored.bodyMarkdown)
    || JSON.stringify(design) !== JSON.stringify(stored.design)
    || applyToAll !== stored.applyToAll || name.trim() !== (existing?.name ?? '')
  const saving = save.isPending || saveNamed.isPending
  const disabled = !overview.canManage || saving
  const configured = hasSignatureContent({ bodyMarkdown, design })
  const showGallery = overview.canManage && (!configured || changingDesign)
  const canSave = dirty && !disabled && !uploads && (!target || Boolean(name.trim() && configured))
  const discard = () => { setDraft({}); setDraftName(undefined); setSaveError(null) }
  const commit = () => {
    if (!canSave) return
    setSaveError(null)
    if (!SignatureDesignSchema.nullable().safeParse(design).success) {
      setSaveError(t('design.invalid'))
      return
    }
    const content = { design, bodyMarkdown: normalizeSignatureTokens(bodyMarkdown) }
    const onError = (cause: unknown) => setSaveError(
      cause instanceof ApiClientError && cause.code === 'SIGNATURE_PICTURE_TOO_LARGE'
        ? t('design.pictureTooLarge', { max: SIGNATURE_PICTURE_UPLOAD_MAX_KB })
        : formErrorMessage(cause, t('panel.saveError')),
    )
    if (target) {
      const parsed = NamedSignatureBodySchema.safeParse({ name, ...content })
      if (!parsed.success) return
      saveNamed.mutate(existing ? { id: existing.id, template: parsed.data }
        : { scope: target.scope, template: parsed.data }, {
        onError, onSuccess: (saved) => { setDraft({}); setDraftName(undefined); onSaved?.(saved.id) },
      })
    } else {
      save.mutate({ applyToAll, ...content }, { onError, onSuccess: () => setDraft({}) })
    }
  }

  return {
    t, name, bodyMarkdown, design, applyToAll, configured, canSave, dirty, saving, disabled, uploads,
    changingDesign, showGallery, saveError, setDraftName, setDraft, setChangingDesign, setUploads, commit, discard,
  }
}

const SignatureForm = ({ overview, target, onSaved }: FormProps) => {
  const navigate = useOpenRoute()
  const {
    t, name, bodyMarkdown, design, applyToAll, configured, canSave, dirty, saving, disabled, uploads,
    changingDesign, showGallery, saveError, setDraftName, setDraft, setChangingDesign, setUploads, commit, discard,
  } = useSignatureForm({ overview, target, onSaved })
  const applyLabel = t('design.useOnEveryAddress')

  return (
    <div className="grid min-w-0 gap-6">
      <Section title={target ? t(`library.${target.scope}`) : t('panel.title')} actions={overview.canManage && configured ? (
        <Button aria-expanded={showGallery} disabled={disabled} onClick={() => setChangingDesign(!changingDesign)}>
          {t('design.change')}
        </Button>
      ) : undefined}>
        {target && overview.canManage ? <label className="grid gap-1">
          <span className="form-field-label">{t('library.name')}</span>
          <input className="admin-input" disabled={disabled} maxLength={120} value={name}
            onChange={(event) => setDraftName(event.currentTarget.value)} />
        </label> : null}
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
        <div inert={saving}>
          <SignatureTemplateEditor disabled={!overview.canManage} fields={overview.fields} value={bodyMarkdown}
            onChange={(markdown) => setDraft((current) => ({ ...current, bodyMarkdown: markdown }))} />
        </div>
        <SignatureDesignControls design={design ?? DEFAULT_SIGNATURE_DESIGN} disabled={disabled}
          onUpload={(uploading) => setUploads((count) => count + (uploading ? 1 : -1))}
          onChange={(change) => setDraft((current) => ({ ...current,
            design: { ...(current.design ?? design ?? DEFAULT_SIGNATURE_DESIGN), ...change } }))} />
      </Section>
      {!target ? <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--sep)] pt-4">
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
      </div> : null}
      <Section title={t('library.examplePreview')}>
        <SignaturePreview bodyMarkdown={bodyMarkdown} design={design} images={overview.images} previewWidths
          identity={sampleIdentity(bodyMarkdown, overview.fields, {
            fullName: 'Jana Nováková', email: 'jana.novakova@example.com',
            values: { POSITION: t('library.examplePosition'), PHONE: '+420 212 345 678' },
          })} />
      </Section>
      {overview.canManage ? <div className="grid gap-2">
        <FormError>{saveError}</FormError>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={!canSave}
            onClick={commit}
            variant="primary"
          >
            {saving ? t('panel.saving') : t('panel.save')}
          </Button>
          {dirty ? (
            <Button
              disabled={disabled || uploads > 0}
              onClick={discard}
            >
              {t('panel.discard')}
            </Button>
          ) : null}
        </div>
      </div> : null}
      {!target && overview.canManage ? <SignatureFieldsManager fields={overview.fields} /> : null}
    </div>
  )
}

const SignatureLibrary = ({ overview, catalog }: { overview: SignatureOverview; catalog: SignatureCatalog }) => {
  const { t } = useTranslation('emailSignatures')
  const remove = useDeleteNamedSignature()
  const [active, setActive] = useState('')
  const [removing, setRemoving] = useState<NamedSignature | null>(null)
  const template = catalog.templates.find(({ id }) => id === active)
  const creating = active === 'organization' || active === 'team'
  const target: EditorTarget | undefined = creating ? { scope: active } : template
  const canManage = target?.scope === 'team' ? catalog.canManageTeam : catalog.canManageOrganization
  const removingId = removing?.id ?? null

  return (
    <div className="grid min-w-0 gap-6">
      <label className="grid gap-1">
        <span className="form-field-label">{t('library.title')}</span>
        <select className="admin-input" value={target ? active : ''} onChange={(event) => {
          setActive(event.currentTarget.value)
        }}>
          <option value="">{t('library.default')}</option>
          {(['organization', 'team'] as const).map((scope) => {
            const templates = catalog.templates.filter((entry) => entry.scope === scope)
            const mayCreate = scope === 'team' ? catalog.canManageTeam : catalog.canManageOrganization
            return templates.length || mayCreate ? (
              <optgroup key={scope} label={t(`library.${scope}`)}>
                {templates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                {mayCreate ? <option value={scope}>{t('library.add')}</option> : null}
              </optgroup>
            ) : null
          })}
        </select>
      </label>
      <SignatureForm key={target ? active : ''} target={target} onSaved={setActive}
        overview={{ ...overview, canManage, images: target ? catalog.images : overview.images }} />
      {template && canManage ? (
        <Button className="justify-self-start" disabled={remove.isPending} onClick={() => setRemoving(template)}>
          {t('library.delete')}
        </Button>
      ) : null}
      <ConfirmMutationDialog
        body={t('library.deleteBody')}
        cancelLabel={t('fields.removeCancel')}
        confirmLabel={t('library.delete')}
        errorFallback={t('library.deleteError')}
        mutation={remove}
        onClose={() => setRemoving(null)}
        onSuccess={() => {
          if (removingId) setActive((current) => (current === removingId ? '' : current))
        }}
        open={Boolean(removing)}
        title={t('library.deleteTitle', { name: removing?.name })}
        variables={removingId}
      />
    </div>
  )
}

export const CompanySignaturePanel = () => {
  const { t } = useTranslation('emailSignatures')
  const { me } = useAuthSession()
  const overview = useSignatureOverview()
  const catalog = useSignatureCatalog()
  return <QueryState errorLabel={t('panel.loadError')} loadingLabel={t('panel.loading')} query={overview}>
    {() => overview.data ? (
      <QueryState errorLabel={t('panel.loadError')} loadingLabel={t('panel.loading')} query={catalog}>
        {() => catalog.data && overview.data ? <SignatureLibrary key={me?.context.teamId}
          overview={overview.data} catalog={catalog.data} /> : null}
      </QueryState>
    ) : null}
  </QueryState>
}
