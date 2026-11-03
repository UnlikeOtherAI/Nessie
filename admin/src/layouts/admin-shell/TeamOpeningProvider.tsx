import { createContext, useContext, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { TeamOpeningOverlay } from './TeamOpeningOverlay'
import { useTeamOpening } from './useTeamOpening'

type TeamOpening = ReturnType<typeof useTeamOpening>

const TeamOpeningContext = createContext<TeamOpening | null>(null)

/**
 * The one owner of a team opening, above the shell's content fence.
 *
 * A switch applies its new session before the browser leaves, and applying it
 * retires the old team's content (lib/team-content-context.ts): the whole
 * authenticated shell, every team switcher in it included, unmounts until the
 * new team is admitted. An opening owned by the switcher died with it, so the
 * switch finished but its landing — the document navigation to the team's
 * address — never ran, and the new team rendered under the old address. Held
 * here, the attempt and its card outlive that remount.
 */
export const TeamOpeningProvider = ({ children }: { children: ReactNode }) => {
  const opening = useTeamOpening()
  const { t } = useTranslation('shell')
  return (
    <TeamOpeningContext.Provider value={opening}>
      {children}
      {opening.openingTeam ? <TeamOpeningOverlay name={opening.openingTeam.name}
        imageUrl={opening.openingTeam.imageUrl} message={t('tenantPortal.openingTeam')} /> : null}
    </TeamOpeningContext.Provider>
  )
}

export const useSharedTeamOpening = (): TeamOpening => {
  const opening = useContext(TeamOpeningContext)
  if (!opening) throw new Error('useSharedTeamOpening must be used within TeamOpeningProvider')
  return opening
}
