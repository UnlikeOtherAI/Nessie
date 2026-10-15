import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsTranslationSettings } from '@nessie/schemas'

import { usePatchQueue } from '../../../hooks/usePatchQueue'
import { useUpdateCommsTranslationSettings } from '../../../facades/comms/translation'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { Switch } from '../../primitives/Switch'
import { Select } from '../../shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

type Choice = Pick<CommsTranslationSettings, 'enabled' | 'provider' | 'model'>

const pairValue = (provider: string, model: string): string => JSON.stringify([provider, model])

/**
 * The team's AI translation, for a team or organisation admin: one switch and
 * the exact model it uses, each saved when it is changed with the revision
 * last read. Nessie never falls back to another model, so the switch turns on
 * only once a model is chosen.
 */
export const CommsTeamTranslationGroup = ({ settings }: { settings: CommsTranslationSettings }) => {
  const { t } = useTranslation('comms')
  const update = useUpdateCommsTranslationSettings()
  const cache = useQueryClient()
  const [chosen, setChosen] = useState<Choice | null>(null)
  const [refusal, setRefusal] = useState<'changed' | 'failed' | null>(null)
  const revision = useRef(settings.revision)
  const { save, saving } = usePatchQueue<Choice>(async (choice) => {
    const saved = await update.mutateAsync({ ...choice, expectedRevision: revision.current })
    revision.current = saved.revision
  }, (_choice, error) => {
    setChosen(null)
    const changed = error instanceof ApiClientError && error.code === 'TRANSLATION_SETTINGS_CHANGED'
    setRefusal(changed ? 'changed' : 'failed')
    if (changed) void cache.invalidateQueries({ queryKey: customerCommsKeys.translationSettings() })
  })
  useEffect(() => {
    if (!chosen) revision.current = settings.revision
    else if (!saving && settings.revision >= revision.current) setChosen(null)
  }, [chosen, saving, settings.revision])

  const current: Choice = chosen ?? { enabled: settings.enabled, provider: settings.provider, model: settings.model }
  const change = (next: Partial<Choice>) => {
    const merged = { ...current, ...next }
    setChosen(merged)
    setRefusal(null)
    save(merged)
  }
  const pair = current.provider && current.model ? pairValue(current.provider, current.model) : ''
  const listed = settings.availableModels.some((option) => pairValue(option.provider, option.model) === pair)
  return (
    <SettingsGroup title={t('translation.thisTeam')}>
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
      {refusal ? (
        <p className={`settings-group-feedback text-sm ${refusal === 'changed'
          ? 'text-[color:var(--tx2)]' : 'text-[color:var(--danger-text)]'}`}
        role={refusal === 'changed' ? 'status' : 'alert'}>
          {t(refusal === 'changed' ? 'translation.changedElsewhere' : 'translation.saveFailed')}
        </p>
      ) : null}
    </SettingsGroup>
  )
}
