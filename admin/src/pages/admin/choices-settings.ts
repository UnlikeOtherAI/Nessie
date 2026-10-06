import type { ChoicesSettings } from '../../components/features/inference-models/home/ModelChoicesScreen'
import {
  canInherit,
  draftFromSettings,
  inheritedValue,
  levelsFrom,
} from '../../components/features/model-tiers/model-tiers-draft'
import type { ModelTiersSettings } from '../../facades/inference-models/model-tiers'

/** The settings answer in the screen's words: what to edit, what is inherited, what is locked. */
export const toChoicesSettings = (settings: ModelTiersSettings): ChoicesSettings => {
  const inherited = inheritedValue(settings)
  const aboveScope = settings.above.setAtScope ?? (settings.scope === 'team' ? 'organization' : 'installation')
  const lockedAt = settings.resolved.lockedAtScope
  return {
    above: canInherit(settings)
      ? {
        enabled: inherited?.enabled ?? false,
        levels: levelsFrom(inherited),
        source: aboveScope === 'installation' ? 'installation' : aboveScope === 'team' ? 'team' : 'organisation',
      }
      : null,
    choices: settings.choices,
    draft: draftFromSettings(settings),
    lockedAbove: lockedAt === 'installation'
      ? 'installation'
      : settings.scope === 'team' && lockedAt === 'organization' ? 'organisation' : null,
    lockedLevels: levelsFrom(settings.resolved.value),
  }
}
