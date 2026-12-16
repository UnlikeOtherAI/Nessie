import type { LiveVerificationState } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Pill } from '../../primitives/Pill'

const tones = {
  target_required: 'warning',
  awaiting_deployment: 'info',
  awaiting_verification: 'info',
  failed: 'danger',
  blocked: 'warning',
  verified: 'success',
} as const

export function LiveVerificationPill({ state }: { state?: LiveVerificationState }) {
  const { t } = useTranslation('projects')
  return state ? <Pill tone={tones[state]} uppercase={false}>{t(`verification.states.${state}`)}</Pill> : null
}
