import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { useTeamInterface } from '../../../facades/team/interface'

/**
 * Guidance, Hours and Agents they may use are one set of components in both
 * interfaces; only the words differ (docs/standards/member-agent-rules.md).
 * The work interface says guidance, agents and admins in every admin language
 * (`settings` namespace); the family interface says house rules, helpers and
 * parents in English and Czech (`family-shell` namespace). Both hold the same
 * keys under `memberRules.`. The family namespace loads when first asked for,
 * so `ready` is false until it has: a caller draws nothing rather than a key.
 */
export const useMemberRulesCopy = () => {
  const family = useTeamInterface() === 'family'
  const { t, i18n, ready } = useTranslation(['settings', 'family-shell'])
  const ns = family ? 'family-shell' : 'settings'
  const copy = useCallback(
    (key: string, options?: Record<string, unknown>): string => t(`memberRules.${key}`, { ...options, ns }),
    [ns, t],
  )
  return { copy, family, language: i18n.resolvedLanguage ?? i18n.language, ready }
}
