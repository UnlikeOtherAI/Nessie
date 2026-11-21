import { DEFAULT_SALES_STAGES, type SalesStage } from '@nessie/schemas'
import type { TFunction } from 'i18next'

/** Translate only the shipped wording. A team's own name and rule travel verbatim. */
export const salesStageText = (t: TFunction<'commsOutbox'>, stage: Pick<SalesStage, 'key' | 'label' | 'instruction'>, field: 'label' | 'instruction') => {
  const preset = DEFAULT_SALES_STAGES.find(candidate => candidate.key === stage.key)
  return preset && preset[field] === stage[field]
    ? t(`sales.${field === 'label' ? 'marks' : 'instructions'}.${stage.key}`, { ns: 'commsOutbox' })
    : stage[field]
}
