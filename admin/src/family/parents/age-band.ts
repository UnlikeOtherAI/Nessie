import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { SupervisionAgeBand } from '@nessie/schemas'

/** "8–9", "Under 6": an age band as the family's words say it (`family-shell` → `supervision.ageBands`). */
export const useAgeBandLabel = () => {
  const { t } = useTranslation('family-shell')
  return useCallback((band: SupervisionAgeBand) => t(`supervision.ageBands.${band}`), [t])
}
