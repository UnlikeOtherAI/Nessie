import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { useTeamInterface } from '../../../facades/team/interface'

/**
 * The supervisors' read and its notice are one component in both interfaces;
 * only the words differ. The work interface says conversations, agents and
 * admins, in every admin language (`settings` namespace); the family
 * interface says chats, helpers and parents, in English and Czech
 * (`family-shell` namespace). Both hold the same keys under `supervision.`.
 * The family namespace loads when it is first asked for, so `ready` is false
 * until it has: a caller draws nothing rather than a raw key.
 */
export const useSupervisionCopy = () => {
  const family = useTeamInterface() === 'family'
  // Both namespaces, each call naming its own: a team switch then never reads
  // one interface's key from the other's namespace for a render.
  const { t, i18n, ready } = useTranslation(['settings', 'family-shell'])
  const ns = family ? 'family-shell' : 'settings'
  const copy = useCallback(
    (key: string, options?: Record<string, unknown>): string => t(`supervision.${key}`, { ...options, ns }),
    [ns, t],
  )
  return { copy, family, language: i18n.resolvedLanguage ?? i18n.language, ready }
}
