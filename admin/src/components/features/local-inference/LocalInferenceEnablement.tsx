import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'

import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
  type SettingScope,
} from '../../../facades/settings/hooks'
import { Switch } from '../../primitives/Switch'
import { FormError, FormSuccess } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { ScopedSettingGate, ScopedSettingLock } from '../settings/ScopedSettingGate'
import { localInferenceEnablementState } from './local-inference-enablement-state'

type LocalInferenceEnablementProps = {
  scope: SettingScope
  /** Required for the team-level cascade; ignored at organisation scope. */
  teamId?: string | null
  /** A live organisation administrator may inspect and set this exact person. */
  userId?: string | null
}

/**
 * The one policy control at the organisation, team and selected-person homes.
 *
 * It owns no device discovery or host state. Enabling this policy only lets an
 * eligible person choose to set up their own computer later, which keeps a
 * browser admin from appearing to have inspected or activated it remotely.
 */
export function useLocalInferenceControl({
  scope, teamId = null, userId = null,
}: LocalInferenceEnablementProps) {
  const { t } = useTranslation('settingsConnections')
  const settings = useScopedSettings(
    scope,
    [SETTING_KEYS.localInferenceEnabled],
    teamId,
    userId,
  )
  const write = useWriteScopedSetting()
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const setting = settingFor(settings.data, SETTING_KEYS.localInferenceEnabled)
  const state = localInferenceEnablementState(setting)
  const description = scope === 'organization' ? t('localInference.policy.descriptionOrganisation')
    : scope === 'team' ? t('localInference.policy.descriptionTeam')
      : t('localInference.policy.descriptionPerson')
  const switchLabel = state.enabled
    ? (scope === 'organization' ? t('localInference.policy.disableOrganisation')
      : scope === 'team' ? t('localInference.policy.disableTeam') : t('localInference.policy.disablePerson'))
    : (scope === 'organization' ? t('localInference.policy.enableOrganisation')
      : scope === 'team' ? t('localInference.policy.enableTeam') : t('localInference.policy.enablePerson'))
  const summary = state.setAtScope
    ? (state.setAtScope === 'organization'
      ? t(state.enabled ? 'localInference.policy.enabledAtOrganisation' : 'localInference.policy.disabledAtOrganisation')
      : state.setAtScope === 'team'
        ? t(state.enabled ? 'localInference.policy.enabledAtTeam' : 'localInference.policy.disabledAtTeam')
        : t(state.enabled ? 'localInference.policy.enabledAtPerson' : 'localInference.policy.disabledAtPerson'))
    : t('localInference.policy.disabledUntilAdmin')

  const commit = (enabled: boolean, locked: boolean, saved: string) => {
    setError(null)
    setSuccess(null)
    write.mutate({
      key: SETTING_KEYS.localInferenceEnabled,
      locked,
      scope,
      teamId,
      userId,
      value: enabled,
    }, {
      onError: (cause) => setError(formErrorMessage(cause, t('models.policySaveFailed'))),
      onSuccess: () => setSuccess(saved),
    })
  }

  return { t, settings, write, error, success, setting, state, description, switchLabel, summary, commit }
}

export const LocalInferenceEnablement = ({
  scope,
  teamId = null,
  userId = null,
}: LocalInferenceEnablementProps) => {
  const { t, settings, write, error, success, setting, state, description, switchLabel, summary, commit } =
    useLocalInferenceControl(
    { scope, teamId, userId },
  )
  return (
    <section className="grid gap-3" data-testid={`local-inference-policy-${scope}`}>
      <QueryState
        errorLabel={t('models.policyLoadFailed')}
        loadingLabel={t('models.policyLoading')}
        query={settings}
      >
        {() => (
          <div className="grid gap-3">
            {/* One row: what it allows, where it stands, and the switch. The
                longer explanation of what this does not do belongs to the
                pages that set the policy, not to one person's dialog. */}
            <ScopedSettingGate setting={setting}>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[color:var(--tx)]">{t('models.allowOwnComputers')}</p>
                  <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{summary}</p>
                  {scope === 'user' ? null : (
                    <p className="mt-1 max-w-3xl text-xs leading-5 text-[color:var(--tx3)]">{description}</p>
                  )}
                </div>
                <span className="flex shrink-0">
                  <Switch
                    checked={state.enabled}
                    disabled={!state.canEdit || write.isPending}
                    label={switchLabel}
                    onChange={(enabled) => commit(
                      enabled,
                      state.lockedHere,
                      t(enabled ? 'localInference.policy.enabled' : 'localInference.policy.disabled'),
                    )}
                  />
                </span>
              </div>
            </ScopedSettingGate>
            {state.canEdit && scope !== 'user' ? (
              <ScopedSettingLock
                disabled={write.isPending}
                locked={state.lockedHere}
                onChange={(locked) => commit(state.enabled, locked, t('localInference.policy.saved'))}
                scope={scope}
              />
            ) : null}
            <FormError>{error}</FormError>
            <FormSuccess>{success}</FormSuccess>
          </div>
        )}
      </QueryState>
    </section>
  )
}
