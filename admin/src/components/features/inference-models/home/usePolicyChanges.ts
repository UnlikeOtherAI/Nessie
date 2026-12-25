import type { ModelResidency } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelsHomeProps } from './ModelsHome'
import type { PlaceChoice } from './models-home-model'
import { accessChangeNeedsConfirm, leavesNoLevel, type AccessChange } from './level-access-model'
import {
  accessNoneConfirm,
  organisationPlaceConfirm,
  requireConfirm,
  teamPlaceConfirm,
  type ConfirmCopy,
} from './residency-confirm'

type Pending = { copy: ConfirmCopy; run: () => void }

export function usePolicyChanges({
  data, onPlaceChange, onRequireChange, onAccessChange,
}: Pick<ModelsHomeProps, 'data' | 'onPlaceChange' | 'onRequireChange' | 'onAccessChange'>) {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const [pending, setPending] = useState<Pending | null>(null)
  // A refusal the page can say before asking the server: the last open level.
  const [refusal, setRefusal] = useState<string | null>(null)
  const { residency, team } = data
  const settings = residency?.state === 'ready' ? residency.settings : null

  const ask = (copy: ConfirmCopy | null, run: () => void) => {
    setRefusal(null)
    if (copy) setPending({ copy, run })
    else run()
  }
  const changeOrganisationPlace = (to: ModelResidency) => {
    if (!settings || to === settings.organisation.value) return
    ask(organisationPlaceConfirm(settings, to, t, tiersT), () => onPlaceChange('organisation', to))
  }
  const changeTeamPlace = (choice: PlaceChoice) => {
    if (!settings?.team || !team || choice === (settings.team.value ?? 'follow')) return
    // Following the organisation and choosing the place it is already in are different answers, both asked.
    ask(teamPlaceConfirm(settings, choice, team, t, tiersT), () => onPlaceChange('team', choice === 'follow' ? null : choice))
  }
  const changeRequired = (required: boolean) => {
    if (!settings) return
    ask(requireConfirm(settings, required, t, tiersT), () => onRequireChange(required))
  }
  const changeAccess = (change: AccessChange) => {
    if (!settings) return
    if (change.access === 'no_one' && leavesNoLevel(settings, change)) {
      setRefusal(t('levels.access.lastLevel'))
      return
    }
    ask(accessChangeNeedsConfirm(settings, change) ? accessNoneConfirm(settings, change, team, t, tiersT) : null,
      () => onAccessChange(change))
  }

  return {
    pending, setPending, refusal, settings, changeOrganisationPlace, changeTeamPlace, changeRequired, changeAccess,
  }
}
