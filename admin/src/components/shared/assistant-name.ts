import { useTranslation } from 'react-i18next'

import { useTeamInterface } from '../../facades/team/interface'

/**
 * What a person's Personal Assistant is called where they are reading. A
 * family calls every assistant Nessie, whatever its row is named ("Personal
 * Assistant" until somebody renames it); a work team shows the stored name, so
 * this is null there and callers keep what they showed before. The family
 * word is `family-shell` → `helpers.nessie`, the one the family's own screens
 * use (docs/plans/2026-11-17-family-teams/build.md → "Open items").
 */
export const useFamilyAssistantName = (): string | null => {
  const family = useTeamInterface() === 'family'
  const { t, ready } = useTranslation('family-shell', { useSuspense: false })
  return family && ready ? t('helpers.nessie') : null
}

/**
 * An agent's name as a screen shows it: the assistant by the family's word
 * when there is one, every other agent by its own name.
 */
export const shownAgentName = (
  agent: { name: string; agentKind?: string | null; personalAssistant?: boolean },
  familyAssistantName: string | null,
): string =>
  familyAssistantName && (agent.agentKind === 'personal_assistant' || agent.personalAssistant === true)
    ? familyAssistantName : agent.name
