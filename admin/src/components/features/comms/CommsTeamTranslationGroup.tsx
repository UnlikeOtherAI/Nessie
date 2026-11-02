import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsTranslationSettings } from '@nessie/schemas'

import { useAutosave } from '../../../hooks/useAutosave'
import { useUpdateCommsTranslationSettings } from '../../../facades/comms/translation'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { Switch } from '../../primitives/Switch'
import { Select } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

type Choice = Pick<CommsTranslationSettings, 'enabled' | 'provider' | 'model'>

const pairValue = (provider: string, model: string): string => JSON.stringify([provider, model])
const choiceOf = ({ enabled, model, provider }: Choice): Choice => ({ enabled, model, provider })
const sameChoice = (left: Choice, right: Choice) =>
  left.enabled === right.enabled && left.provider === right.provider && left.model === right.model

/**
 * The team's AI translation, for a team or organisation admin: one switch and
 * the exact model it uses, each saved when it is changed with the revision
 * last read (`useAutosave`). Nessie never falls back to another model, so the
 * switch turns on only once a model is chosen.
 */
export const CommsTeamTranslationGroup = ({ settings }: { settings: CommsTranslationSettings }) => {
  const { t } = useTranslation('comms')
  const update = useUpdateCommsTranslationSettings()
  const cache = useQueryClient()
  // What the admin last chose, shown until the settings read says the same.
  const [chosen, setChosen] = useState<Choice | null>(null)
  const refused = useRef<Choice | null>(null)
  const revision = useRef(settings.revision)
  const autosave = useAutosave<Choice>(async (choice) => {
    const saved = await update.mutateAsync({ ...choice, expectedRevision: revision.current })
    revision.current = saved.revision
  }, (choice, error) => {
    setChosen(null)
    refused.current = choice
    if (error instanceof ApiClientError && error.code === 'TRANSLATION_SETTINGS_CHANGED') {
      void cache.invalidateQueries({ queryKey: customerCommsKeys.translationSettings() })
    }
  })
  useEffect(() => {
    if (!chosen) revision.current = settings.revision
    else if (sameChoice(chosen, settings)) setChosen(null)
  }, [chosen, settings])

  const current = chosen ?? choiceOf(settings)
  const change = (next: Partial<Choice>) => {
    const merged = { ...current, ...next }
    setChosen(merged)
    autosave.save(merged)
  }
  // Someone else's change is shown, not overwritten by trying again.
  const changedElsewhere = autosave.error instanceof ApiClientError
    && autosave.error.code === 'TRANSLATION_SETTINGS_CHANGED'
  const pair = current.provider && current.model ? pairValue(current.provider, current.model) : ''
  const listed = settings.availableModels.some((option) => pairValue(option.provider, option.model) === pair)
  return (
    <SettingsGroup
      description={(
        <SaveStatus error={changedElsewhere ? t('translation.changedElsewhere') : null}
          onRetry={changedElsewhere ? undefined : () => { if (refused.current) change(refused.current) }}
          state={autosave.state} />
      )}
      title={t('translation.thisTeam')}
    >
      <SettingsRow description={pair ? undefined : t('translation.chooseModelFirst')} layout="compact-action"
        title={t('translation.aiTranslation')}>
        <Switch checked={current.enabled} disabled={!pair} label={t('translation.teamTranslation')}
          onChange={(enabled) => change({ enabled })} />
      </SettingsRow>
      <SettingsRow title={t('translation.model')}>
        <Select aria-label={t('translation.model')} onChange={(event) => {
          const [provider, model] = JSON.parse(event.target.value) as [string, string]
          change({ provider, model })
        }} size="compact" value={listed ? pair : ''}>
          {!listed ? <option disabled value="">{t('translation.chooseModel')}</option> : null}
          {settings.availableModels.map((option) => (
            <option key={pairValue(option.provider, option.model)} value={pairValue(option.provider, option.model)}>
              {option.displayName} · {option.providerDisplayName}
            </option>
          ))}
        </Select>
      </SettingsRow>
    </SettingsGroup>
  )
}
