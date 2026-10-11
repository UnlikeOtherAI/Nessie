import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { EmptyState } from '../../components/shared/EmptyState'
import { FormError, FormSuccess } from '../../components/shared/FormActions'
import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { Icon } from '../../components/primitives/icons'
import { DeepCrmTeamControls } from '../../components/features/deep-crm/DeepCrmTeamControls'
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
  const [accessToken, setAccessToken] = useState('')
  const [dedicatedScopeConfirmed, setDedicatedScopeConfirmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  // A DeepCRM save also turned agent access on: say so, and where tools are chosen.
  const [savedAgents, setSavedAgents] = useState(false)
  const data = authorities.data
  const team = data?.teams.find((row) => row.id === teamId)
  const current = data?.authorities.find((row) => row.teamId === teamId)
  const provider: Provider = requestedProvider ?? arrivedProvider ?? current?.provider ?? 'deepcrm'
  // Older servers did not say; only an explicit `false` means DeepCRM is absent.
  const deepCrmAvailable = data?.deepCrmAvailable !== false
  const canConfigure = team?.canConfigure ?? false
  // What the field shows: the person's edit, else the team's saved mapping,
  // else DeepCRM's standard template — so a team on the template can save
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

  const clearMessages = () => {
    setError(null)
    setSaved(null)
    setSavedAgents(false)
  }
  const choose = (next: Provider) => {
    setRequestedProvider(next)
    clearMessages()
  }
  // The DeepCRM agent-tools verdict is for the team this session acts in, so
  // its line — and Sync as me — belongs under that team's saved choice only.
  const agentLine = current?.provider === 'deepcrm'

  const editMapping = (field: DeepCrmMappingField, value: string) => {
    setMappingEdits((edits) => ({ ...edits, [field]: value }))
    setInvalidFields((fields) => fields.filter((row) => row !== field))
  }

  const save = async () => {
    if (!canConfigure) return
    clearMessages()
    if (provider === 'deepcrm') {
      const invalid = invalidMappingFields(mapping)
      setInvalidFields(invalid)
      setFieldMessageKey('errors.mappingField')
      if (invalid.length) return
    }
    try {
      if (provider === 'deepcrm') {
        const emailAttribute = mapping.emailAttribute.trim()
        const phoneAttribute = mapping.phoneAttribute.trim()
        await select.mutateAsync({
          teamId,
          body: {
            provider,
            objectType: mapping.objectType.trim(),
            displayNameAttribute: mapping.displayNameAttribute.trim(),
            ...(emailAttribute ? { emailAttribute } : {}),
            ...(phoneAttribute ? { phoneAttribute } : {}),
          },
        })
        setMappingEdits({})
      } else {
        await select.mutateAsync({
          teamId,
          body: { provider, accessToken, dedicatedScopeConfirmed },
        })
        setAccessToken('')
      }
      setSaved(t(provider === 'deepcrm' ? 'settings.deepCrmReady' : 'settings.saved'))
      setSavedAgents(provider === 'deepcrm')
    } catch (cause) {
      const failure = crmSaveFailure(cause, provider)
      setInvalidFields(failure.fields)
      setFieldMessageKey(failure.messageKey)
      // A refusal that landed on its fields is already said there.
      if (!failure.fields.length) setError(t(`settings.${failure.messageKey}`))
    }
  }

  const mappingField = (field: DeepCrmMappingField, required: boolean) => (
    <FormField
      error={invalidFields.includes(field) ? t(`settings.${fieldMessageKey}`) : undefined}
      help={t(`settings.${field}Help`)}
      label={t(`settings.${field}`)}
      required={required}
    >
      <Input autoCapitalize="off" autoComplete="off" disabled={!canConfigure} mono
        onChange={(event) => editMapping(field, event.target.value)}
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
                    <details className="grid gap-3" open={customMapping || invalidFields.length > 0 || undefined}>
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
                ) : (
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
                  </div>
                )}
                {canConfigure ? (
                  <button className="admin-button admin-button-primary justify-self-start"
                    disabled={select.isPending || (provider === 'deepcrm' && (!team.externalTeamId || !deepCrmAvailable))}
                    onClick={() => void save()} type="button">{t('settings.save')}</button>
                ) : null}
                <FormError>{error}</FormError>
                <FormSuccess>
                  {saved ? (
                    <>
                      {saved}
                      {savedAgents ? (
                        <>
                          {' '}
                          {t('settings.deepCrmReadyAgents')}{' '}
                          <Link className="underline" to="/admin/agents">{t('settings.openAgents')}</Link>
                        </>
                      ) : null}
                    </>
                  ) : null}
                </FormSuccess>
              </section>
            </div>
          ) : <EmptyState>{t('settings.noTeams')}</EmptyState>}
        </QueryState>
      </PageBody>
    </div>
  )
}

export default CommsCrmSettingsPage
