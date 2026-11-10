import type { ModelResidency } from '@nessie/schemas'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useModelResidency, useSaveModelResidency } from '../../../../facades/inference-models/tiers'
import { useOrganizationAdministration } from '../../../../facades/organization/hooks'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
} from '../../../../facades/settings/hooks'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { residencyName } from '../../model-tiers/tier-copy'
import { ModelsHome } from './ModelsHome'
import { ownComputersOf } from './models-home-read'
import {
  residencyChoiceOf,
  type ModelsHomeData,
  type ModelsScope,
  type ResidencyChoice,
  type ResidencyPolicy,
} from './models-home-model'

type ModelsScopeHomeProps = {
  scope: ModelsScope
  /** The Organisation pages' scope switch, already resolved for this viewer. */
  scopeStrip: ReactNode
}

type Message = { text: string; tone: 'danger' | 'success' }

/**
 * Admin › AI models at one scope, wired: where the scope's models may run is
 * read and written through its own route, the levels shown are the ones that
 * route answers with, and the own-computers policy is the scoped setting it
 * always was. Nothing here is a second copy of a decision.
 */
export const ModelsScopeHome = ({ scope, scopeStrip }: ModelsScopeHomeProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const teamId = scope.kind === 'team' ? scope.teamId : undefined
  const settingScope = teamId ? 'team' : 'organization'

  // A choice that failed silently would leave an owner believing work stays
  // somewhere it does not — the one outcome this page must never produce.
  const [message, setMessage] = useState<Message | null>(null)
  // A change waits for a confirm: it moves every agent here onto other models.
  const [pending, setPending] = useState<ResidencyChoice | null>(null)

  const residency = useModelResidency(settingScope, teamId)
  const saveResidency = useSaveModelResidency()
  const status = useOrganizationAdministration()
  // The policy's read is refused without the standing, so it is not asked for.
  const policy = useScopedSettings(settingScope, status === 'allowed' ? [SETTING_KEYS.localInferenceEnabled] : [], teamId ?? null)
  const writePolicy = useWriteScopedSetting()
  const policySetting = settingFor(policy.data, SETTING_KEYS.localInferenceEnabled)

  const settings = residency.data
  const writeResidency = (value: ModelResidency | null, locked: boolean) => {
    setMessage(null)
    saveResidency.mutate(
      { scope: settingScope, ...(teamId ? { teamId } : { locked }), value },
      {
        onError: (error) => setMessage({ text: formErrorMessage(error, t('residency.saveFailed')), tone: 'danger' }),
        onSuccess: () => setMessage({ text: t('residency.saved'), tone: 'success' }),
      },
    )
  }
  const writeOwnComputers = (value: boolean, locked: boolean) => {
    setMessage(null)
    writePolicy.mutate(
      { key: SETTING_KEYS.localInferenceEnabled, locked, scope: settingScope, teamId: teamId ?? null, value },
      {
        onError: (error) => setMessage({ text: formErrorMessage(error, t('rows.ownComputers.saveFailed')), tone: 'danger' }),
        onSuccess: () => setMessage({ text: t('rows.ownComputers.saved'), tone: 'success' }),
      },
    )
  }
  const ownComputers = ownComputersOf(status, policySetting)
  const lockedForTeams = ownComputers.standing === 'allowed' && ownComputers.lockedForTeams
  const ownEnabled = ownComputers.standing === 'allowed' && ownComputers.enabled

  const residencyPolicy: ResidencyPolicy = settings
    ? { settings, state: 'ready' }
    : residency.isError
      ? { message: formErrorMessage(residency.error, t('residency.loadFailed')), state: 'failed' }
      : { state: 'loading' }
  const data: ModelsHomeData = { ownComputers, residency: residencyPolicy, scope }
  // What a pending choice would put in force, in the words of the dialog.
  const pendingResidency = pending === null || !settings ? null
    : pending === 'inherit' ? settings.organisation?.value ?? settings.effective : pending

  return (
    <>
      <ModelsHome
        data={data}
        notice={message ? (
          <Notice role={message.tone === 'danger' ? 'alert' : 'status'} size="sm" tone={message.tone}>{message.text}</Notice>
        ) : null}
        onOwnComputersChange={(enabled) => writeOwnComputers(enabled, lockedForTeams)}
        onOwnComputersLockChange={(locked) => writeOwnComputers(ownEnabled, locked)}
        onResidencyChange={(choice) => {
          if (settings && choice !== residencyChoiceOf(settings)) setPending(choice)
        }}
        onResidencyLockChange={(locked) => {
          if (settings) writeResidency(settings.own.value, locked)
        }}
        scopeStrip={scopeStrip}
      />
      <ConfirmDialog
        body={(
          <p>
            {scope.kind === 'team'
              ? t('residency.confirmBodyTeam', { team: scope.teamName })
              : t('residency.confirmBodyOrganisation')}
          </p>
        )}
        confirmLabel={t('residency.confirm')}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending !== null && settings) writeResidency(pending === 'inherit' ? null : pending, settings.own.locked)
          setPending(null)
        }}
        open={pending !== null}
        pending={saveResidency.isPending}
        title={t('residency.confirmTitle', { residency: pendingResidency ? residencyName(pendingResidency, tiersT) : '' })}
      />
    </>
  )
}
