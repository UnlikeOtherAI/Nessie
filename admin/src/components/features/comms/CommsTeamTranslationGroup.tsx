import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { AgentModelTierSchema, type CommsTranslationSettings } from '@nessie/schemas'

import { useAutosave } from '../../../hooks/useAutosave'
import { useUpdateCommsTranslationSettings } from '../../../facades/comms/translation'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { Switch } from '../../primitives/Switch'
import { Select } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { modelTierName } from '../model-tiers/tier-copy'
import { offerRunsOn } from '../model-tiers/tier-options'

type Choice = Pick<CommsTranslationSettings, 'enabled' | 'modelTier'>

const choiceOf = ({ enabled, modelTier }: Choice): Choice => ({ enabled, modelTier })
const sameChoice = (left: Choice, right: Choice) =>
  left.enabled === right.enabled && left.modelTier === right.modelTier

/**
 * The team's AI translation, for a team or organisation admin: one switch and
 * the level it runs on, each saved when it is changed with the revision last
 * read (`useAutosave`). The level is one of the team's own, so translation
 * runs where the team's models may run; the switch turns on only once a level
 * is chosen.
 */
export const CommsTeamTranslationGroup = ({ settings }: { settings: CommsTranslationSettings }) => {
  const { t } = useTranslation('comms')
  const { t: tiersT } = useTranslation('modelTiers')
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
  const tier = current.modelTier
  const offered = settings.availableTiers.some((offer) => offer.tier === tier)
  const nothingOffered = settings.availableTiers.length === 0
  return (
    <SettingsGroup
      description={(
        <SaveStatus error={changedElsewhere ? t('translation.changedElsewhere') : null}
          onRetry={changedElsewhere ? undefined : () => { if (refused.current) change(refused.current) }}
          state={autosave.state} />
      )}
      title={t('translation.thisTeam')}
    >
      <SettingsRow description={tier ? undefined : t('translation.chooseLevelFirst')} layout="compact-action"
        title={t('translation.aiTranslation')}>
        <Switch checked={current.enabled} disabled={!tier} label={t('translation.teamTranslation')}
          onChange={(enabled) => change({ enabled })} />
      </SettingsRow>
      <SettingsRow description={nothingOffered ? t('translation.noLevels') : undefined} title={t('translation.level')}>
        <Select aria-label={t('translation.level')} disabled={nothingOffered}
          onChange={(event) => change({ modelTier: AgentModelTierSchema.parse(event.target.value) })}
          size="compact" value={tier ?? ''}>
          {tier ? null : <option disabled value="">{t('translation.chooseLevel')}</option>}
          {/* A level this team is no longer offered stays named until another is chosen. */}
          {tier && !offered ? <option value={tier}>{modelTierName(tier, tiersT)}</option> : null}
          {settings.availableTiers.map((offer) => (
            <option key={offer.tier} value={offer.tier}>
              {modelTierName(offer.tier, tiersT)} · {offerRunsOn(offer)}
            </option>
          ))}
        </Select>
      </SettingsRow>
    </SettingsGroup>
  )
}
