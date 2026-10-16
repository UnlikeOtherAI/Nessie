import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { EmptyState } from '../../components/shared/EmptyState'
import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { Icon } from '../../components/primitives/icons'
import { DeepCrmTeamControls } from '../../components/features/deep-crm/DeepCrmTeamControls'
import { useAutosave } from '../../hooks/useAutosave'
import { usePhoneNavigation } from '../../layouts/admin-shell/PhoneNavigationProvider'
import { useConsumedIntent } from '../../navigation/intent'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  useCustomerAuthorities,
  useSelectCustomerAuthority,
} from '../../facades/comms-crm/hooks'
import {
  crmSaveFailure, DEEPCRM_DEFAULT_MAPPING, invalidMappingFields,
  type DeepCrmMappingField,
} from '../../facades/comms-crm/setup-errors'

type Provider = 'deepcrm' | 'hubspot'

/**
 * What one write sends: the whole choice, since the endpoint takes the whole
 * object. A DeepCRM choice carries its four field names, empty for "none";
 * a HubSpot one its token, which is submitted whole and never autosaved.
 */
type CrmChoice =
  | ({ provider: 'deepcrm' } & Record<DeepCrmMappingField, string>)
  | { accessToken: string; dedicatedScopeConfirmed: boolean; provider: 'hubspot' }

const choiceBody = (choice: CrmChoice): Record<string, unknown> => {
  if (choice.provider === 'hubspot') {
    return { provider: 'hubspot', accessToken: choice.accessToken, dedicatedScopeConfirmed: choice.dedicatedScopeConfirmed }
  }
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

/**
 * Admin › Clients › Customer records: where the active team keeps its
 * contacts and businesses. Two choices, said in a person's words — Nessie's
 * own records, ready without connecting anything, or the team's HubSpot. The
 * DeepCRM field names stay available under a fold for the one team on a
 * custom schema; nobody else reads them.
 */
export const CommsCrmSettingsPage = () => {
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? ''
  const draftScope = `${me?.user.id}:${me?.context.organizationId}:${teamId}`
  return <TeamCrmSettingsPage isSuperAdmin={me?.user.superAdmin ?? false} key={draftScope} teamId={teamId} />
}

/** One radio with its name and the sentence that says what choosing it means. */
const ProviderChoice = ({ checked, description, disabled, label, onChoose, value }: {
  checked: boolean
  description: string
  disabled: boolean
  label: string
  onChoose: () => void
  value: Provider
}) => (
  <label className="flex items-start gap-3 text-sm text-[var(--tx)]">
    <input checked={checked} className="mt-1" disabled={disabled} name="crm-provider" onChange={onChoose}
      type="radio" value={value} />
    <span className="grid gap-0.5">
      <span className="font-medium">{label}</span>
      <span className="text-[var(--tx2)]">{description}</span>
    </span>
  </label>
)

/**
 * The page saves as it changes (docs/standards/design-system.md → "Settings
 * save as they change"): choosing Nessie records saves at once, a field name
 * when the person leaves it, and HubSpot when its token is submitted with
 * Connect HubSpot. A refusal about a field is said under that field; any
 * other is said on the one status line, and the choice draws back.
 */
const TeamCrmSettingsPage = ({ isSuperAdmin, teamId }: { isSuperAdmin: boolean; teamId: string }) => {
  const { t } = useTranslation('commsCrm')
  const navigation = usePhoneNavigation()
  const authorities = useCustomerAuthorities()
  const select = useSelectCustomerAuthority()
  // The Clients home's "Connect HubSpot" arrives with the choice already made:
  // a one-shot instruction, so a reload shows what the team has saved.
  const arrival = useConsumedIntent('provider')
  const arrivedProvider: Provider | null = arrival.value === 'hubspot' ? 'hubspot' : null
  // What the person picked on this screen, which outranks how they arrived.
  const [requestedProvider, setRequestedProvider] = useState<Provider | null>(null)
  const [mappingEdits, setMappingEdits] = useState<Partial<Record<DeepCrmMappingField, string>>>({})
  const [invalidFields, setInvalidFields] = useState<DeepCrmMappingField[]>([])
  const [fieldMessageKey, setFieldMessageKey] = useState('errors.mappingField')
  // Once open, the fold stays open while the names in it are corrected.
  const [foldOpen, setFoldOpen] = useState(false)
  const [accessToken, setAccessToken] = useState('')
  const [dedicatedScopeConfirmed, setDedicatedScopeConfirmed] = useState(false)
  // The refusal the status line says, when it did not land on a field, and
  // whether trying the same again could go differently (an unreachable CRM).
  const [refusal, setRefusal] = useState<string | null>(null)
  const [retryable, setRetryable] = useState(false)
  const data = authorities.data
  const team = data?.teams.find((row) => row.id === teamId)
  const current = data?.authorities.find((row) => row.teamId === teamId)
  // Nothing is chosen until the team has chosen: an unsaved choice is never drawn as a saved one.
  const provider: Provider | null = requestedProvider ?? arrivedProvider ?? current?.provider ?? null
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
    || current.emailAttribute || current.phoneAttribute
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
    if (choice.provider === 'deepcrm') sentDeepCrm.current = JSON.stringify(body)
    else setAccessToken('')
  }, (choice, cause) => {
    const failure = crmSaveFailure(cause, choice.provider)
    setInvalidFields(failure.fields)
    setFieldMessageKey(failure.messageKey)
    // A refusal that landed on its fields is said there, and the names stay to be corrected.
    setRefusal(failure.fields.length ? null : t(`settings.${failure.messageKey}`))
    setRetryable(failure.messageKey === 'saveFailed' || failure.messageKey.endsWith('Unreachable'))
    if (!failure.fields.length && choice.provider === 'deepcrm') setRequestedProvider(null)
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
  const choose = (next: Provider) => {
    setRequestedProvider(next)
    setRefusal(null)
    if (next === 'deepcrm') saveDeepCrm(mapping)
  }
  const connectHubSpot = () => {
    if (!canConfigure) return
    setRefusal(null)
    autosave.save({ accessToken, dedicatedScopeConfirmed, provider: 'hubspot' })
  }
  // The DeepCRM agent-tools verdict is for the team this session acts in, so
  // its line — and Sync as me — belongs under that team's saved choice only.
  const agentLine = current?.provider === 'deepcrm'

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
              {isSuperAdmin ? (
                <Link className="text-sm text-[color:var(--accent)]" to={`/settings/hubspot?team=${encodeURIComponent(teamId)}`}>
                  <Icon className="mr-1 inline-block h-4 w-4" name="lock" />
                  {t('settings.hubSpotSync')}
                </Link>
              ) : null}
              {!canConfigure ? (
                <p className="text-sm text-[var(--tx2)]">{t('settings.adminRequired')}</p>
              ) : null}
              <section className="admin-form-surface grid gap-5 p-5">
                <fieldset className="grid gap-3">
                  <legend className="form-field-label">{t('detail.provider')}</legend>
                  <ProviderChoice
                    checked={provider === 'deepcrm'}
                    description={t('settings.deepCrmDescription')}
                    disabled={!canConfigure}
                    label={t('settings.deepCrm')}
                    onChoose={() => choose('deepcrm')}
                    value="deepcrm"
                  />
                  <ProviderChoice
                    checked={provider === 'hubspot'}
                    description={t('settings.hubSpotDescription')}
                    disabled={!canConfigure}
                    label={t('settings.hubSpot')}
                    onChoose={() => choose('hubspot')}
                    value="hubspot"
                  />
                </fieldset>
                {provider === 'deepcrm' ? (
                  <div className="grid gap-3">
                    {!team.externalTeamId ? (
                      <p className="text-sm text-[var(--danger-text)]">{t('settings.uoaRequired')}</p>
                    ) : null}
                    {!deepCrmAvailable ? (
                      <p className="text-sm text-[var(--danger-text)]">{t('settings.errors.deepCrmNotInstalled')}</p>
                    ) : current?.provider === 'deepcrm' ? (
                      <p className="text-sm text-[var(--tx2)]">{t('settings.deepCrmConnected')}</p>
                    ) : null}
                    {deepCrmAvailable && agentLine ? <DeepCrmTeamControls surface="crm_settings" /> : null}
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
                ) : provider === 'hubspot' ? (
                  <div className="grid gap-3">
                    {current?.provider === 'hubspot' && current.providerAccountId ? (
                      <p className="text-sm text-[var(--tx2)]">
                        {t('settings.portalId')}: {current.providerAccountId}
                      </p>
                    ) : null}
                    <FormField help={t('settings.serviceTokenHelp')} label={t('settings.serviceToken')}>
                      <input autoComplete="off" className="admin-input" disabled={!canConfigure}
                        onChange={(event) => setAccessToken(event.target.value)} type="password" value={accessToken} />
                    </FormField>
                    <label className="flex items-start gap-2 text-sm text-[var(--tx2)]">
                      <input checked={dedicatedScopeConfirmed} disabled={!canConfigure}
                        onChange={(event) => setDedicatedScopeConfirmed(event.target.checked)} type="checkbox" />
                      {t('settings.dedicatedScope')}
                    </label>
                    {canConfigure ? (
                      <button className="admin-button admin-button-primary justify-self-start"
                        disabled={autosave.state === 'saving' || !accessToken.trim()}
                        onClick={connectHubSpot} type="button">{t('settings.connectHubSpot')}</button>
                    ) : null}
                  </div>
                ) : null}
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
