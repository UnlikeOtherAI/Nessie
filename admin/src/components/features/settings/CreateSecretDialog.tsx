import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SecretScopeType } from '@nessie/schemas'

import type { ProjectRecord } from '../../../lib/api-client'
import { secretScopeWritable } from '../../../lib/secret-scopes'
import type { CreateSecretInput } from '../../../facades/secrets/hooks'
import type { SecretPageScope } from './SecretMetadataTable'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { Switch } from '../../primitives/Switch'

type CreateSecretDialogProps = {
  onClose: () => void
  onCreate: (input: CreateSecretInput) => Promise<unknown>
  onSaved: () => void
  open: boolean
  /** The page's level; it decides which scopes this form may write into. */
  pageScope: SecretPageScope
  pending: boolean
  projects: ProjectRecord[]
  /** The organisation and the working team, which a shared key is saved for. */
  scopeIds: { organization: string; team: string }
  /** From `useIsOrganizationAdmin`: owners and admins may write shared scopes. */
  viewerIsOrganizationAdmin: boolean
}

/**
 * The scopes each page may create into, the first being the one it opens on:
 * Saved keys a person's own or a project's, Keys the working team's or the
 * whole organisation's.
 */
export const SECRET_CREATION_SCOPES: Record<SecretPageScope, readonly SecretScopeType[]> = {
  personal: ['personal', 'project'],
  team: ['team', 'organization'],
}

/**
 * The scopes this viewer may create into from `pageScope`: the page's own,
 * less any their role may not write. Empty means the page has nothing for them
 * to create, so it offers no "New secret" at all.
 */
export const secretCreationScopes = (
  pageScope: SecretPageScope,
  viewer: { viewerIsOrganizationAdmin: boolean },
): readonly SecretScopeType[] =>
  SECRET_CREATION_SCOPES[pageScope].filter((scope) => secretScopeWritable(scope, viewer))

type SecretFormValues = {
  locked: boolean
  name: string
  scopeId: string
  scopeType: SecretScopeType
  value: string
}
type SecretFieldErrors = Partial<Record<'name' | 'project' | 'value', string>>

const secretNameIsValid = (name: string): boolean => /^[A-Z][A-Z0-9_]*$/.test(name)

/**
 * A lock is only meaningful where something sits below. `personal` is the
 * bottom of the chain, so the switch is absent there rather than present and
 * ignored — the API refuses `locked` on a personal secret outright.
 */
export const scopeCanLock = (scopeType: SecretScopeType): boolean => scopeType !== 'personal'

export const buildSecretCreateInput = ({
  locked,
  name,
  scopeId,
  scopeType,
  value,
}: SecretFormValues): CreateSecretInput | null => {
  const normalizedName = name.trim().toUpperCase()
  const scopeIdRequired = scopeType !== 'personal'
  if (!secretNameIsValid(normalizedName) || !value || (scopeIdRequired && !scopeId)) {
    return null
  }
  return {
    name: normalizedName,
    value,
    scopeType,
    ...(scopeIdRequired ? { scopeId } : {}),
    ...(locked && scopeCanLock(scopeType) ? { locked: true } : {}),
  }
}

/**
 * The settings entry point for a new vault secret, used at every level of the
 * secrets panel. The mutation remains owned by the secrets facade at the page
 * boundary; this dialog owns only the temporary form state, including the
 * secret value until it is submitted.
 *
 * Who a key is for is a field of the key, chosen here: Keys saves one for the
 * team the person is working in or for the whole organisation, and Saved keys
 * a person's own (or, for an organisation owner or admin, a project's). No
 * other team is offered — another team's keys are saved from that team. Nor
 * does the form offer a scope the viewer's role may not write
 * (`secretCreationScopes`); the page renders this dialog only when at least
 * one is left.
 */
export const CreateSecretDialog = ({
  onClose,
  onCreate,
  onSaved,
  open,
  pageScope,
  pending,
  projects,
  scopeIds,
  viewerIsOrganizationAdmin,
}: CreateSecretDialogProps) => {
  const { t } = useTranslation('settings')
  const permitted = secretCreationScopes(pageScope, { viewerIsOrganizationAdmin })
  // A session with no team has no team to save a key for.
  const scopes = permitted.filter((scope) => scope !== 'team' || scopeIds.team !== '')
  // What this page writes but the viewer may not, said where the choice would be.
  const withheld = SECRET_CREATION_SCOPES[pageScope].filter((scope) => !permitted.includes(scope))
  const defaultScope = scopes[0] as SecretScopeType
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [scopeType, setScopeType] = useState<SecretScopeType>(defaultScope)
  const [projectId, setProjectId] = useState('')
  const [locked, setLocked] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<SecretFieldErrors>({})

  // A project secret names a project the person picks; a team's is the working
  // team's and the organisation's the organisation's — neither is a choice.
  const scopeId = scopeType === 'project'
    ? projectId
    : scopeType === 'team' ? scopeIds.team : scopeType === 'organization' ? scopeIds.organization : ''

  const resetForm = () => {
    setName('')
    setValue('')
    setScopeType(defaultScope)
    setProjectId('')
    setLocked(false)
    setFormError(null)
    setFieldErrors({})
  }

  const handleClose = () => {
    resetForm()
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const errors: SecretFieldErrors = {}
    const normalizedName = name.trim().toUpperCase()
    if (!normalizedName) errors.name = t('secrets.keyRequired')
    else if (!secretNameIsValid(normalizedName)) errors.name = t('secrets.keyInvalid')
    if (!value) errors.value = t('secrets.valueRequired')
    if (scopeType === 'project' && !projectId) errors.project = t('secrets.projectRequired')
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return
    const input = buildSecretCreateInput({ locked, name, scopeId, scopeType, value })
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

  /**
   * Opens the dialog on the first field rather than on whatever the shell
   * finds first — which is the close cross, since it precedes the form in the
   * DOM. The dialog carried this before the form moved to `FormField`; it was
   * dropped because the field no longer had a fixed id to target, and a person
   * opening "Add a key" then had to tab out of Close to start typing.
   */
  const nameRef = useRef<HTMLInputElement>(null)

  return (
    <Dialog
      description={t('secrets.createDescription')}
      dismissDisabled={pending}
      initialFocusRef={nameRef}
      onClose={handleClose}
      open={open}
      title={t('secrets.addKey')}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void handleSubmit(event)}>
        <FormField error={fieldErrors.name} help={t('secrets.keyHelp')} label={t('secrets.secretKey')} required>
          <Input
            autoComplete="off"
            onChange={(event) => {
              setName(event.target.value.toUpperCase())
              setFieldErrors((current) => ({ ...current, name: undefined }))
            }}
            placeholder={t('secrets.keyPlaceholder')}
            ref={nameRef}
            value={name}
          />
        </FormField>

        <FormField error={fieldErrors.value} label={t('secrets.value')} required>
          <Input
            autoComplete="off"
            onChange={(event) => {
              setValue(event.target.value)
              setFieldErrors((current) => ({ ...current, value: undefined }))
            }}
            type="password"
            value={value}
          />
        </FormField>

        {scopes.length > 1 ? (
          <ChoiceGroup
            label={t('secrets.availableTo')}
            onChange={(next) => {
              setScopeType(next)
              setFieldErrors((current) => ({ ...current, project: undefined }))
            }}
            options={scopes.map((scope) => ({ label: t(`secrets.audience.${scope}`), value: scope }))}
            value={scopeType}
          />
        ) : withheld.length > 0 ? (
          // Where Project would have been: this one is theirs alone, and a
          // project's is someone else's to save, so they know whom to ask.
          <p className="text-sm text-[color:var(--tx3)]">
            {t('secrets.withheldScope', { scopes: withheld.map((scope) => t(`secrets.scopes.${scope}`)).join(', ') })}
          </p>
        ) : null}

        {scopeType === 'project' ? (
          <FormField error={fieldErrors.project} label={t('secrets.project')} required>
            <Select
              onChange={(event) => {
                setProjectId(event.target.value)
                setFieldErrors((current) => ({ ...current, project: undefined }))
              }}
              value={projectId}
            >
              <option value="">{t('secrets.chooseProject')}</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </Select>
          </FormField>
        ) : null}

        {scopeCanLock(scopeType) ? (
          <div className="flex items-start gap-3">
            <Switch
              checked={locked}
              label={t('secrets.lockLabel')}
              onChange={setLocked}
            />
            <div className="grid gap-0.5 text-sm">
              <span className="text-[color:var(--tx2)]">{t('secrets.lockLabel')}</span>
              <span className="text-[color:var(--tx3)]">{t('secrets.lockCopy')}</span>
            </div>
          </div>
        ) : null}

        <FormError>{formError}</FormError>

        <FormActions>
          <button className="admin-button admin-button-secondary" onClick={handleClose} type="button">
            {t('common.cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={pending}
            type="submit"
          >
            {pending ? t('common.saving') : t('secrets.saveSecurely')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
