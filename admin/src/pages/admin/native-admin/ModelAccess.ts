import { AGENT_MODEL_TIERS, MODEL_LEVEL_ACCESS, type ModelLevelAccess } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import {
  accessOf, teamAccessChoiceOf, teamAccessChoices, type AccessChange,
} from '../../../components/features/inference-models/home/level-access-model'
import { placeInForce, type ModelsHomeData } from '../../../components/features/inference-models/home/models-home-model'
import { estimateLine } from '../../../components/features/model-tiers/estimate-copy'
import { modelTierDescription, modelTierName, residencyName } from '../../../components/features/model-tiers/tier-copy'
import { offerRunsOn } from '../../../components/features/model-tiers/tier-options'

export function useLevelRows(
  { team, residency, levels }: ModelsHomeData, change: (update: AccessChange) => void, saving: boolean,
): AdminItem[] {
  const { t, i18n } = useTranslation('aiModels')
  const { t: tiers } = useTranslation('modelTiers')
  const { t: setup } = useTranslation('agentSetup')
  const settings = residency?.state === 'ready' ? residency.settings : null
  const reader = levels?.state === 'ready' ? levels : null
  const location = settings ? placeInForce(settings) : reader?.residency
  if (!location) return []
  const ladder = settings?.ladders[location] ?? reader?.offers ?? []
  const credits = settings?.referenceCredits ?? reader?.referenceCredits ?? null
  const place = residencyName(location, tiers)
  const rows: AdminItem[] = [{ id: 'levels', kind: 'row', label: t('levels.title'), detail: team
    ? t('levels.intro', { residency: place, team: team.name }) : t('levels.introNoTeam', { residency: place }) }]
  if (!ladder.length) return [...rows, { id: 'empty', kind: 'notice', tone: 'warning',
    label: t('levels.none', { residency: place }) }]
  const accessLabel = (value: ModelLevelAccess) => t(`levels.access.${value === 'no_one' ? 'none' : value}`)
  for (const tier of AGENT_MODEL_TIERS) {
    const offer = ladder.find(entry => entry.tier === tier)
    const name = modelTierName(tier, tiers)
    if (!offer) {
      rows.push({ id: tier, kind: 'row', label: name, detail: t('levels.access.row.none') })
      continue
    }
    const admins = reader?.offers.find(entry => entry.tier === tier)?.access === 'admins'
    rows.push({ id: tier, kind: 'row', label: name, detail: [
      modelTierDescription(tier, tiers), estimateLine(offer.estimate, credits, setup, i18n.language),
      tiers('runsOnModel', { model: offerRunsOn(offer) }), admins && t('levels.access.row.admins'),
    ].filter(Boolean).join('\n') })
    if (!settings) continue
    const organisation = accessOf(settings.organisation.levelAccess, tier)
    const id = 'org-' + tier
    const label = t('levels.access.forOrganisation', { level: name })
    if (settings.canEdit.organisation && !saving) rows.push({ id, kind: 'select', label, selected: organisation,
      choices: MODEL_LEVEL_ACCESS.map(access => ({ id: access, label: accessLabel(access),
        run: () => change({ level: 'organisation', access, tier }) })) })
    else rows.push({ id, kind: 'row', label, detail: accessLabel(organisation) })
    if (team && settings.team && !settings.organisation.required && settings.canEdit.team && !saving) {
      rows.push({ id: 'team-' + tier, kind: 'select', selected: teamAccessChoiceOf(settings, tier),
        label: t('levels.access.forTeam', { level: name, team: team.name }),
        choices: teamAccessChoices(organisation).map(access => ({
          id: access, label: access === 'follow' ? t('levels.access.follow') : accessLabel(access),
          run: () => change({ level: 'team', access: access === 'follow' ? null : access, tier }),
        })) })
    }
  }
  if (settings && team) rows.push({ id: 'rule', kind: 'notice', label: [
    settings.organisation.required ? t('levels.access.required') : t('levels.access.teamRule', { team: team.name }),
    t('levels.access.adminsMeans', { team: team.name }), t('levels.access.whatItControls'),
  ].join(' ') })
  else if (settings) rows.push({ id: 'rule', kind: 'notice', label: t('levels.access.whatItControls') })
  return rows
}
