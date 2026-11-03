import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'

/**
 * The service writer's refusals a person can act on, in words, placed under
 * the control that caused them; anything else is the generic line.
 */
const REFUSAL_KEYS: Record<string, string> = {
  NAME_TAKEN: 'services.refusals.nameTaken',
  OPEN_REQUESTS: 'services.refusals.openRequests',
  AUTOMATIC_NEEDS_MANAGER: 'services.refusals.notManager',
  NO_TEAM_BROWSER: 'services.refusals.noBrowser',
  CAPABILITY_UNAVAILABLE: 'services.refusals.capabilityUnavailable',
  SENDER_ON_WEBSITE: 'services.refusals.senderOnWebsite',
  SERVICES_UNAVAILABLE: 'services.refusals.unavailable',
  SERVICE_LIMIT: 'services.refusals.tooMany',
}

export const useServiceRefusal = () => {
  const { t } = useTranslation('comms')
  return (cause: unknown): string => {
    const key = cause instanceof ApiClientError ? REFUSAL_KEYS[cause.code ?? ''] : undefined
    return t(key ?? 'services.changeError')
  }
}
