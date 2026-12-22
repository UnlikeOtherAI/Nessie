import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SECRET_FIELD_LIMITS, isHttpUrl, normalizeWebAddress, type SecretScopeType } from '@nessie/schemas'
import type { ProjectRecord } from '../../../lib/api-client'
import { secretScopeWritable } from '../../../lib/secret-scopes'
import type { CreateSecretInput } from '../../../facades/secrets/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Switch } from '../../primitives/Switch'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormDialog } from '../../shared/FormDialog'
import { FormField } from '../../shared/FormField'

type CreateSecretDialogProps = {
  onClose: () => void
  onCreate: (input: CreateSecretInput) => Promise<unknown>
  onSaved: () => void
  open: boolean
  pending: boolean
  projects: ProjectRecord[]
  scopeIds: { organization: string; team: string }
  viewerIsOrganizationAdmin: boolean
}

export const SECRET_CREATION_SCOPES: readonly SecretScopeType[] = ['personal', 'project', 'team', 'organization']

export const secretCreationScopes = (
  viewer: { viewerIsOrganizationAdmin: boolean },
): readonly SecretScopeType[] =>
  SECRET_CREATION_SCOPES.filter((scope) => secretScopeWritable(scope, viewer))

export const secretNameIsValid = (name: string): boolean => /^[A-Z][A-Z0-9_]*$/.test(name)

export const scopeCanLock = (scopeType: SecretScopeType): boolean => scopeType !== 'personal'

type SecretFormValues = {
  locked: boolean
  name: string
  scopeId: string
  scopeType: SecretScopeType
  value: string
  note?: string
  userName?: string
  webAddress?: string
}
type SecretFieldErrors = Partial<Record<'name' | 'project' | 'value' | 'webAddress', string>>

export const buildSecretCreateInput = ({
  locked,
  name,
  note = '',
  scopeId,
  scopeType,
  userName = '',
  value,
  webAddress = '',
}: SecretFormValues): CreateSecretInput | null => {
  const normalizedName = name.trim().toUpperCase()
  const scopeIdRequired = scopeType !== 'personal'
  const address = normalizeWebAddress(webAddress)
  if (!secretNameIsValid(normalizedName) || !value || (scopeIdRequired && !scopeId)
    || (address && !isHttpUrl(address))) {
    return null
  }
  return {
    name: normalizedName,
    scopeType,
    value,
    ...(scopeIdRequired ? { scopeId } : {}),
    ...(locked && scopeCanLock(scopeType) ? { locked: true } : {}),
    ...(userName.trim() ? { userName: userName.trim() } : {}),
    ...(address ? { webAddress: address } : {}),
    ...(note.trim() ? { note: note.trim() } : {}),
  }
}

export const SecretLoginDetailFields = ({
  note,
  noteRows = 2,
  onNoteChange,
  onUserNameChange,
  onWebAddressChange,
  userName,
  webAddress,
  webAddressError,
}: {
  note: string
  noteRows?: number
  onNoteChange: (value: string) => void
  onUserNameChange: (value: string) => void
  onWebAddressChange: (value: string) => void
  userName: string
  webAddress: string
  webAddressError?: string
}) => {
  const { t } = useTranslation('settings')
  return (
    <>
      <FormField label={t('secrets.userName')}>
        <Input autoComplete="off" maxLength={SECRET_FIELD_LIMITS.userName} onChange={(e) => onUserNameChange(e.target.value)} value={userName} />
      </FormField>
      <FormField error={webAddressError} label={t('secrets.webAddress')}>
        <Input inputMode="url" maxLength={SECRET_FIELD_LIMITS.webAddress} onChange={(e) => onWebAddressChange(e.target.value)} placeholder="example.com" value={webAddress} />
      </FormField>
      <FormField label={t('secrets.note')}>
        <Textarea
          maxLength={SECRET_FIELD_LIMITS.note}
          onChange={(e) => onNoteChange(e.target.value)}
          rows={noteRows}
          value={note} />
      </FormField>
    </>
  )
}

export function useCreateKey({ viewerIsOrganizationAdmin, scopeIds, onCreate, onSaved, onClose }:
  Pick<CreateSecretDialogProps, 'viewerIsOrganizationAdmin' | 'scopeIds' | 'onCreate' | 'onSaved' | 'onClose'>) {
  const { t } = useTranslation('settings')
  const permitted = secretCreationScopes({ viewerIsOrganizationAdmin })
  const scopes = permitted.filter((scope) => scope !== 'team' || scopeIds.team !== '')
  const withheld = SECRET_CREATION_SCOPES.filter((scope) => !permitted.includes(scope))
  const defaultScope = scopes[0] as SecretScopeType
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [scopeType, setScopeType] = useState<SecretScopeType>(defaultScope)
  const [projectId, setProjectId] = useState('')
  const [locked, setLocked] = useState(false)
  const [userName, setUserName] = useState('')
  const [webAddress, setWebAddress] = useState('')
  const [note, setNote] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<SecretFieldErrors>({})
  const nameRef = useRef<HTMLInputElement>(null)

  const scopeId = scopeType === 'project'
    ? projectId
    : scopeType === 'team' ? scopeIds.team : scopeType === 'organization' ? scopeIds.organization : ''

  const clearError = (key: keyof SecretFieldErrors) =>
    setFieldErrors((current) => ({ ...current, [key]: undefined }))

  const resetForm = () => {
    setName(''); setValue(''); setScopeType(defaultScope); setProjectId(''); setLocked(false)
    setUserName(''); setWebAddress(''); setNote(''); setFormError(null); setFieldErrors({})
  }

  const handleClose = () => { resetForm(); onClose() }

  const handleSubmit = async ({ name, note, userName, value, webAddress }: {
    name: string; note: string; userName: string; value: string; webAddress: string
  }) => {
    if (!scopes.includes(scopeType)) return
    const errors: SecretFieldErrors = {}
    const normalizedName = name.trim().toUpperCase()
    if (!normalizedName) errors.name = t('secrets.keyRequired')
    else if (!secretNameIsValid(normalizedName)) errors.name = t('secrets.keyInvalid')
    if (!value) errors.value = t('secrets.valueRequired')
    if (scopeType === 'project' && !projectId) errors.project = t('secrets.projectRequired')
    const address = normalizeWebAddress(webAddress)
    if (address && !isHttpUrl(address)) errors.webAddress = t('secrets.webAddressInvalid')
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return
    const input = buildSecretCreateInput({ locked, name, note, scopeId, scopeType, userName, value, webAddress })
    if (!input) return

    setFormError(null)
    setFieldErrors({})
    try {
      await onCreate(input)
      resetForm()
      onSaved()
    } catch (caught) {
      setFormError(formErrorMessage(caught, t('secrets.saveFailed')))
    }
  }

  return { t, scopes, withheld, name, setName, value, setValue, scopeType, setScopeType, projectId, setProjectId,
    locked, setLocked, userName, setUserName, webAddress, setWebAddress, note, setNote, formError, fieldErrors, nameRef,
    clearError, handleClose, handleSubmit }
}

export const CreateSecretDialog = (props: CreateSecretDialogProps) => {
  const { open, pending, projects } = props
  const { t, scopes, withheld, name, setName, value, setValue, scopeType, setScopeType, projectId, setProjectId,
    locked, setLocked, userName, setUserName, webAddress, setWebAddress, note, setNote, formError, fieldErrors, nameRef,
    clearError, handleClose, handleSubmit } = useCreateKey(props)
  return (
    <FormDialog
      cancelLabel={t('common.cancel')}
      description={t('secrets.createDescription')}
      error={formError}
      initialFocusRef={nameRef}
      noValidate
      onClose={handleClose}
      onSubmit={(event) => { event.preventDefault(); void handleSubmit({ name, note, userName, value, webAddress }) }}
      open={open}
      pending={pending}
      pendingLabel={t('common.saving')}
      submitLabel={t('secrets.saveSecurely')}
      title={t('secrets.addKey')}
    >
      <FormField error={fieldErrors.name} help={t('secrets.keyHelp')} label={t('secrets.secretKey')} required>
        <Input
          autoComplete="off"
          onChange={(e) => { setName(e.target.value.toUpperCase()); clearError('name') }}
          placeholder={t('secrets.keyPlaceholder')}
          ref={nameRef}
          value={name}
        />
      </FormField>
      <FormField error={fieldErrors.value} label={t('secrets.value')} required>
        <Input
          autoComplete="off"
          onChange={(e) => { setValue(e.target.value); clearError('value') }}
          type="password"
          value={value}
        />
      </FormField>
      <SecretLoginDetailFields
        note={note}
        onNoteChange={setNote}
        onUserNameChange={setUserName}
        onWebAddressChange={(next) => { setWebAddress(next); clearError('webAddress') }}
        userName={userName}
        webAddress={webAddress}
        webAddressError={fieldErrors.webAddress}
      />
      {scopes.length > 1 ? (
        <ChoiceGroup
          label={t('secrets.availableTo')}
          onChange={(next) => { setScopeType(next); clearError('project') }}
          options={scopes.map((scope) => ({ label: t(`secrets.audience.${scope}`), value: scope }))}
          value={scopeType}
        />
      ) : withheld.length > 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('secrets.withheldScope', { scopes: withheld.map((scope) => t(`secrets.scopes.${scope}`)).join(', ') })}
        </p>
      ) : null}
      {scopeType === 'project' ? (
        <FormField error={fieldErrors.project} label={t('secrets.project')} required>
          <Select onChange={(e) => { setProjectId(e.target.value); clearError('project') }} value={projectId}>
            <option value="">{t('secrets.chooseProject')}</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </Select>
        </FormField>
      ) : null}
      {scopeCanLock(scopeType) ? (
        <div className="flex items-start gap-3">
          <Switch checked={locked} label={t('secrets.lockLabel')} onChange={setLocked} />
          <div className="grid gap-0.5 text-sm">
            <span className="text-[color:var(--tx2)]">{t('secrets.lockLabel')}</span>
            <span className="text-[color:var(--tx3)]">{t('secrets.lockCopy')}</span>
          </div>
        </div>
      ) : null}
    </FormDialog>
  )
}
