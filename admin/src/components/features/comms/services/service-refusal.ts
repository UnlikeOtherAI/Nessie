import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'

/**
 * The service writer's refusals a person can act on, in words, placed under
 * the control that caused them; anything else is the generic line.
 */
const REFUSAL_KEYS: Record<string, string> = {
  SERVICE_NAME_TAKEN: 'services.refusals.nameTaken',
  SERVICE_OPEN_REQUESTS: 'services.refusals.openRequests',
  SERVICE_AUTOMATIC_REQUIRES_MANAGER: 'services.refusals.notManager',
  SERVICE_BROWSER_UNAVAILABLE: 'services.refusals.noBrowser',
  SERVICES_LIMIT: 'services.refusals.tooMany',
}

export const useServiceRefusal = () => {
  const { t } = useTranslation('comms')
  return (cause: unknown): string => {
    const key = cause instanceof ApiClientError ? REFUSAL_KEYS[cause.code ?? ''] : undefined
    return t(key ?? 'services.changeError')
  }
}
