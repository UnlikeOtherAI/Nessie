import { useTranslation } from 'react-i18next'

import { ChoiceGroup } from '../../shared/ChoiceGroup'
import type { InferenceId, InferenceOption } from '../../../lib/deep-test-model'

/** What is offered while DeepTest has not said: the same as when it offers no choice. */
export const DEFAULT_INFERENCE: readonly InferenceOption[] = [
  { available: true, id: 'external' }, { available: false, id: 'nessie' },
]

/**
 * Where a review's AI runs. It names the place and never a model: which models read the code is DeepTest's
 * to choose. A place that is not available yet stays on the list, greyed out.
 */
export const InferenceChoice = ({ disabled = false, onChange, options, value }: {
  disabled?: boolean
  onChange: (value: InferenceId) => void
  options: readonly InferenceOption[]
  value: InferenceId
}) => {
  const { t } = useTranslation('deepTest')
  return (
    <div data-testid="deep-test-inference">
      <ChoiceGroup label={t('inference.label')} onChange={onChange} options={options.map(({ available, id }) => ({
        description: available ? t(`inference.${id}.text`) : t('inference.later', { what: t(`inference.${id}.text`) }),
        disabled: disabled || !available,
        label: t(`inference.${id}.label`),
        value: id,
      }))} value={value} variant="card" />
    </div>
  )
}
