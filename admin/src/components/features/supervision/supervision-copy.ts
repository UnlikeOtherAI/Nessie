import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { useTeamInterface } from '../../../facades/team/interface'

/**
 * The supervisors' read and its notice are one component in both interfaces;
 * only the words differ. The work interface says conversations, agents and
 * admins, in every admin language (`settings` namespace); the family
 * interface says chats, helpers and parents, in English and Czech
 * (`family-shell` namespace). Both hold the same keys under `supervision.`.
 */
export const useSupervisionCopy = () => {
  const family = useTeamInterface() === 'family'
  const { t, i18n } = useTranslation(family ? 'family-shell' : 'settings')
  const copy = useCallback(
    (key: string, options?: Record<string, unknown>): string => t(`supervision.${key}`, options ?? {}),
    [t],
  )
  return { copy, family, language: i18n.resolvedLanguage ?? i18n.language }
}
