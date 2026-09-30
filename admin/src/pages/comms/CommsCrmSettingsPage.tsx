import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { EmptyState } from '../../components/shared/EmptyState'
import { FormError, FormSuccess } from '../../components/shared/FormActions'
import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { DeepCrmTeamControls } from '../../components/features/deep-crm/DeepCrmTeamControls'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  useCustomerAuthorities,
  useSelectCustomerAuthority,
} from '../../facades/comms-crm/hooks'
import {
  crmSaveFailure, DEEPCRM_DEFAULT_MAPPING, invalidMappingFields,
  type DeepCrmMappingField,
} from '../../facades/comms-crm/setup-errors'

export const CommsCrmSettingsPage = () => {
  const { t } = useTranslation('commsCrm')
  const navigate = useNavigate()
  const authorities = useCustomerAuthorities()
  const select = useSelectCustomerAuthority()
  const [requestedTeamId, setRequestedTeamId] = useState('')
  const [requestedProvider, setRequestedProvider] = useState<'deepcrm' | 'hubspot' | null>(null)
  const [mappingEdits, setMappingEdits] = useState<Partial<Record<DeepCrmMappingField, string>>>({})
  const [invalidFields, setInvalidFields] = useState<DeepCrmMappingField[]>([])
  const [fieldMessageKey, setFieldMessageKey] = useState('errors.mappingField')
  const [accessToken, setAccessToken] = useState('')
  const [dedicatedScopeConfirmed, setDedicatedScopeConfirmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  // A DeepCRM save also turned agent access on: say so, and where tools are chosen.
  const [savedAgents, setSavedAgents] = useState(false)
  const { me } = useAuthSession()

  const data = authorities.data
  const teamId = requestedTeamId || data?.teams[0]?.id || ''
  const team = data?.teams.find((row) => row.id === teamId)
  const current = data?.authorities.find((row) => row.teamId === teamId)
  const provider = requestedProvider ?? current?.provider ?? 'deepcrm'
  // Older servers did not say; only an explicit `false` means DeepCRM is absent.
  const deepCrmAvailable = data?.deepCrmAvailable !== false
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

  const clearMessages = () => {
    setError(null)
    setSaved(null)
    setSavedAgents(false)
  }
  // The DeepCRM agent-tools verdict is for the team this session acts in, so
  // its line — and Sync as me — belongs under that team's saved choice only.
  const agentLine = current?.provider === 'deepcrm' && teamId === me?.context.teamId

  const editMapping = (field: DeepCrmMappingField, value: string) => {
    setMappingEdits((edits) => ({ ...edits, [field]: value }))
    setInvalidFields((fields) => fields.filter((row) => row !== field))
  }

  const save = async () => {
    if (!teamId) return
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
      <Input autoCapitalize="off" autoComplete="off" disabled={!team?.canConfigure} mono
        onChange={(event) => editMapping(field, event.target.value)}
        spellCheck={false} value={mapping[field]} />
    </FormField>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        backLabel={t('settings.back')}
        onBack={() => void navigate('/comms/accounts')}
        title={t('settings.title')}
        subtitle={t('settings.subtitle')}
      />
      <PageBody>
        <QueryState
          query={authorities}
          loadingLabel={t('loading')}
          errorLabel={t('settings.loadFailed')}
        >
          {() => data?.teams.length ? (
            <div className="grid w-full gap-5">
              <label className="grid gap-1 text-sm text-[var(--tx2)]">
                <span>{t('settings.team')}</span>
                <select className="admin-input" value={teamId} onChange={(event) => {
                  setRequestedTeamId(event.target.value)
                  setRequestedProvider(null)
                  setMappingEdits({})
                  setInvalidFields([])
                  clearMessages()
                }}>
                  {data.teams.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </select>
              </label>
              <Link className="text-sm text-[color:var(--accent)]" to={`/settings/hubspot?team=${encodeURIComponent(teamId)}`}>
                {t('settings.hubSpotSync')}
              </Link>
              {team && !team.canConfigure ? (
                <p className="text-sm text-[var(--tx2)]">{t('settings.adminRequired')}</p>
              ) : null}
              {team && !team.externalTeamId && provider === 'deepcrm' ? (
                <p className="text-sm text-[var(--danger-text)]">{t('settings.uoaRequired')}</p>
              ) : null}
              <div className="grid gap-2">
                <label className="flex items-center gap-2 text-sm text-[var(--tx)]">
                  <input checked={provider === 'deepcrm'} disabled={!team?.canConfigure}
                    name="crm-provider" onChange={() => { setRequestedProvider('deepcrm'); clearMessages() }} type="radio" />
                  {t('settings.deepCrm')}
                </label>
                <label className="flex items-center gap-2 text-sm text-[var(--tx)]">
                  <input checked={provider === 'hubspot'} disabled={!team?.canConfigure}
                    name="crm-provider" onChange={() => { setRequestedProvider('hubspot'); clearMessages() }} type="radio" />
                  {t('settings.hubSpot')}
                </label>
              </div>
              {provider === 'deepcrm' ? (
                <div className="grid gap-3">
                  <p className="text-sm text-[var(--tx2)]">{t('settings.deepCrmDescription')}</p>
                  {mappingField('objectType', true)}
                  {mappingField('displayNameAttribute', true)}
                  {mappingField('emailAttribute', false)}
                  {mappingField('phoneAttribute', false)}
                  {!deepCrmAvailable ? (
                    <p className="text-sm text-[var(--danger-text)]">{t('settings.errors.deepCrmNotInstalled')}</p>
                  ) : current?.provider === 'deepcrm' ? (
                    <p className="text-sm text-[var(--tx2)]">{t('settings.deepCrmConnected')}</p>
                  ) : null}
                  {deepCrmAvailable && agentLine ? <DeepCrmTeamControls surface="crm_settings" /> : null}
                </div>
              ) : (
                <div className="grid gap-3">
                  <p className="text-sm text-[var(--tx2)]">{t('settings.hubSpotDescription')}</p>
                  {current?.provider === 'hubspot' && current.providerAccountId ? (
                    <p className="text-sm text-[var(--tx2)]">
                      {t('settings.portalId')}: {current.providerAccountId}
                    </p>
                  ) : null}
                  <label className="grid gap-1 text-sm text-[var(--tx2)]">
                    <span>{t('settings.serviceToken')}</span>
                    <input autoComplete="off" className="admin-input" disabled={!team?.canConfigure}
                      onChange={(event) => setAccessToken(event.target.value)} type="password" value={accessToken} />
                  </label>
                  <label className="flex items-start gap-2 text-sm text-[var(--tx2)]">
                    <input checked={dedicatedScopeConfirmed} disabled={!team?.canConfigure}
                      onChange={(event) => setDedicatedScopeConfirmed(event.target.checked)} type="checkbox" />
                    {t('settings.dedicatedScope')}
                  </label>
                </div>
              )}
              {team?.canConfigure ? (
                <button className="admin-button admin-button-primary justify-self-start" disabled={select.isPending || (provider === 'deepcrm' && (!team.externalTeamId || !deepCrmAvailable))}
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
            </div>
          ) : <EmptyState>{t('settings.noTeams')}</EmptyState>}
        </QueryState>
      </PageBody>
    </div>
  )
}

export default CommsCrmSettingsPage
