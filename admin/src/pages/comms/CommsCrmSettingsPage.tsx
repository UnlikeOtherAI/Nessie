import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '../../components/shared/EmptyState'
import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { DeepCrmTeamControls } from '../../components/features/deep-crm/DeepCrmTeamControls'
import { useAutosave } from '../../hooks/useAutosave'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  useCustomerAuthorities,
  useSelectCustomerAuthority,
} from '../../facades/comms-crm/hooks'
import {
  crmSaveFailure, DEEPCRM_DEFAULT_MAPPING, invalidMappingFields,
  type DeepCrmMappingField,
} from '../../facades/comms-crm/setup-errors'

type CrmChoice = { provider: 'deepcrm' } & Record<DeepCrmMappingField, string>

const choiceBody = (choice: CrmChoice): Record<string, unknown> => {
  const emailAttribute = choice.emailAttribute.trim()
  const phoneAttribute = choice.phoneAttribute.trim()
  return {
    provider: 'deepcrm',
    objectType: choice.objectType.trim(),
    displayNameAttribute: choice.displayNameAttribute.trim(),
    ...(emailAttribute ? { emailAttribute } : {}),
    ...(phoneAttribute ? { phoneAttribute } : {}),
  }
}

/** DeepCRM is linked automatically; this page owns advanced mapping and connection repair. */
export const CommsCrmSettingsPage = () => {
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? ''
  const draftScope = `${me?.user.id}:${me?.context.organizationId}:${teamId}`
  return <TeamCrmSettingsPage key={draftScope} teamId={teamId} />
}

const TeamCrmSettingsPage = ({ teamId }: { teamId: string }) => {
  const { t } = useTranslation('commsCrm')
  const navigation = usePhoneNavigation()
  const authorities = useCustomerAuthorities()
  const select = useSelectCustomerAuthority()
  const [mappingEdits, setMappingEdits] = useState<Partial<Record<DeepCrmMappingField, string>>>({})
  const [invalidFields, setInvalidFields] = useState<DeepCrmMappingField[]>([])
  const [fieldMessageKey, setFieldMessageKey] = useState('errors.mappingField')
  // Once open, the fold stays open while the names in it are corrected.
  const [foldOpen, setFoldOpen] = useState(false)
  // The refusal the status line says, when it did not land on a field, and
  // whether trying the same again could go differently (an unreachable CRM).
  const [refusal, setRefusal] = useState<string | null>(null)
  const [retryable, setRetryable] = useState(false)
  const data = authorities.data
  const team = data?.teams.find((row) => row.id === teamId)
  const current = data?.authorities.find((row) => row.teamId === teamId && row.provider === 'deepcrm')
  // Older servers did not say; only an explicit `false` means DeepCRM is absent.
  const deepCrmAvailable = data?.deepCrmAvailable !== false
  const canConfigure = team?.canConfigure ?? false
  // What the field shows: the person's edit, else the team's saved mapping,
  // else DeepCRM's standard template — so a team on the template saves
  // without knowing its keys.
  const mapping: Record<DeepCrmMappingField, string> = {
    objectType: mappingEdits.objectType ?? current?.objectType ?? DEEPCRM_DEFAULT_MAPPING.objectType,
    displayNameAttribute: mappingEdits.displayNameAttribute
      ?? current?.displayNameAttribute ?? DEEPCRM_DEFAULT_MAPPING.displayNameAttribute,
    emailAttribute: mappingEdits.emailAttribute
      ?? current?.emailAttribute ?? DEEPCRM_DEFAULT_MAPPING.emailAttribute,
    phoneAttribute: mappingEdits.phoneAttribute
      ?? current?.phoneAttribute ?? DEEPCRM_DEFAULT_MAPPING.phoneAttribute,
  }
  // The fold opens itself when a saved mapping departs from the template or a
  // refusal landed on a field: the person then needs to see the names.
  const customMapping = Boolean(current && (
    (current.objectType && current.objectType !== DEEPCRM_DEFAULT_MAPPING.objectType)
    || (current.displayNameAttribute && current.displayNameAttribute !== DEEPCRM_DEFAULT_MAPPING.displayNameAttribute)
    || (current.emailAttribute && current.emailAttribute !== DEEPCRM_DEFAULT_MAPPING.emailAttribute)
    || (current.phoneAttribute && current.phoneAttribute !== DEEPCRM_DEFAULT_MAPPING.phoneAttribute)
  ))
  // What the server holds for DeepCRM — the last body this page sent, else the
  // team's saved choice — so leaving a field nobody changed sends nothing.
  const sentDeepCrm = useRef<string | null>(null)
  const heldDeepCrm = sentDeepCrm.current ?? (current?.provider === 'deepcrm' ? JSON.stringify(choiceBody({
    provider: 'deepcrm',
    objectType: current.objectType ?? DEEPCRM_DEFAULT_MAPPING.objectType,
    displayNameAttribute: current.displayNameAttribute ?? DEEPCRM_DEFAULT_MAPPING.displayNameAttribute,
    emailAttribute: current.emailAttribute ?? '',
    phoneAttribute: current.phoneAttribute ?? '',
  })) : null)

  const autosave = useAutosave<CrmChoice>(async (choice) => {
    const body = choiceBody(choice)
    await select.mutateAsync({ teamId, body })
    sentDeepCrm.current = JSON.stringify(body)
  }, (choice, cause) => {
    const failure = crmSaveFailure(cause, choice.provider)
    setInvalidFields(failure.fields)
    setFieldMessageKey(failure.messageKey)
    // A refusal that landed on its fields is said there, and the names stay to be corrected.
    setRefusal(failure.fields.length ? null : t(`settings.${failure.messageKey}`))
    setRetryable(failure.messageKey === 'saveFailed' || failure.messageKey.endsWith('Unreachable'))
  })

  const deepCrmReady = canConfigure && Boolean(team?.externalTeamId) && deepCrmAvailable
  /** Sends the DeepCRM choice with these field names, once they would be taken. */
  const saveDeepCrm = (names: Record<DeepCrmMappingField, string>) => {
    if (!deepCrmReady) return
    const invalid = invalidMappingFields(names)
    setInvalidFields(invalid)
    setFieldMessageKey('errors.mappingField')
    if (invalid.length) return
    const choice: CrmChoice = { provider: 'deepcrm', ...names }
    // Unchanged is nothing to send — unless the last write failed, when it puts the line right.
    if (JSON.stringify(choiceBody(choice)) === heldDeepCrm && autosave.state !== 'failed') return
    setRefusal(null)
    autosave.save(choice)
  }
  const editMapping = (field: DeepCrmMappingField, value: string) => {
    setMappingEdits((edits) => ({ ...edits, [field]: value }))
    setInvalidFields((fields) => fields.filter((row) => row !== field))
  }

  const mappingField = (field: DeepCrmMappingField, required: boolean) => (
    <FormField
      error={invalidFields.includes(field) ? t(`settings.${fieldMessageKey}`) : undefined}
      help={t(`settings.${field}Help`)}
      label={t(`settings.${field}`)}
      required={required}
    >
      <Input autoCapitalize="off" autoComplete="off" disabled={!canConfigure} mono
        onBlur={() => saveDeepCrm(mapping)}
        onChange={(event) => editMapping(field, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') saveDeepCrm(mapping)
        }}
        spellCheck={false} value={mapping[field]} />
    </FormField>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Back dispatches through the shared resolver: the screen that opened
          this page when there is one, else the registry's parent, Admin. */}
      <ScreenHeader
        backLabel={t('settings.back')}
        onBack={() => navigation?.performRouteBack()}
        subtitle={t('settings.subtitle')}
        title={t('settings.title')}
      />
      <PageBody>
        <QueryState
          query={authorities}
          loadingLabel={t('loading')}
          errorLabel={t('settings.loadFailed')}
        >
          {() => team ? (
            <div className="grid w-full gap-5">
              {!canConfigure ? (
                <p className="text-sm text-[var(--tx2)]">{t('settings.adminRequired')}</p>
              ) : null}
              <section className="admin-form-surface grid gap-5 p-5">
                  <div className="grid gap-3">
                    {!team.externalTeamId ? (
                      <p className="text-sm text-[var(--danger-text)]">{t('settings.uoaRequired')}</p>
                    ) : null}
                    {!deepCrmAvailable ? (
                      <p className="text-sm text-[var(--danger-text)]">{t('settings.errors.deepCrmNotInstalled')}</p>
                    ) : current ? (
                      <p className="text-sm text-[var(--tx2)]">{t('settings.automatic')}</p>
                    ) : null}
                    {deepCrmAvailable && current ? <DeepCrmTeamControls surface="crm_settings" /> : null}
                    <details className="grid gap-3" onToggle={(event) => setFoldOpen(event.currentTarget.open)}
                      open={foldOpen || customMapping || invalidFields.length > 0}>
                      <summary className="cursor-pointer text-sm font-medium text-[color:var(--lnk)] hover:underline">
                        {t('settings.advanced')}
                      </summary>
                      <p className="text-sm text-[var(--tx2)]">{t('settings.advancedHelp')}</p>
                      {mappingField('objectType', true)}
                      {mappingField('displayNameAttribute', true)}
                      {mappingField('emailAttribute', false)}
                      {mappingField('phoneAttribute', false)}
                    </details>
                  </div>
                {canConfigure ? (
                  <SaveStatus error={refusal} onRetry={retryable ? autosave.retry : undefined}
                    state={autosave.state} />
                ) : null}
              </section>
            </div>
          ) : <EmptyState>{t('settings.noTeams')}</EmptyState>}
        </QueryState>
      </PageBody>
    </div>
  )
}

export default CommsCrmSettingsPage
