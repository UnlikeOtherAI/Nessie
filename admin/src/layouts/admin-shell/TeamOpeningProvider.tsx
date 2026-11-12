import { createContext, useContext, type ReactNode } from 'react'

import { EntryHold, useEntryDeparting } from '../../providers/EntryStageProvider'
import { TeamOpeningOverlay } from './TeamOpeningOverlay'
import { useTeamOpening } from './useTeamOpening'

type TeamOpening = ReturnType<typeof useTeamOpening>

const TeamOpeningContext = createContext<TeamOpening | null>(null)

/**
 * The one owner of a team somebody picked, above every boundary that remounts
 * the screen they picked it on.
 *
 * A switch applies its new session before the browser leaves. Applying it
 * retires the old team's content (lib/team-content-context.ts) and re-resolves
 * its appearance (providers/ThemeProvider.tsx), which unmounts the shell and
 * the organisation's team list, every picker in them included. The landing —
 * the document navigation to the team's address — still has to run after
 * that, so the attempt lives here and not in the picker. For as long as it
 * runs it holds the entry stage, naming the team that was picked, and owns
 * focus over the screen the card covers.
 *
 * Once the document is leaving, that screen is gone and the focus owner goes
 * with it: if the browser never leaves, the card's own Try again has to be
 * within reach of the keyboard.
 */
export const TeamOpeningProvider = ({ children }: { children: ReactNode }) => {
  const departing = useEntryDeparting()
  const opening = useTeamOpening(departing)
  return (
    <TeamOpeningContext.Provider value={opening}>
      {children}
      {opening.openingTeam ? <>
        <EntryHold identity={{ name: opening.openingTeam.name, imageUrl: opening.openingTeam.imageUrl }} />
        {departing ? null : <TeamOpeningOverlay />}
      </> : null}
    </TeamOpeningContext.Provider>
  )
}

export const useSharedTeamOpening = (): TeamOpening => {
  const opening = useContext(TeamOpeningContext)
  if (!opening) throw new Error('useSharedTeamOpening must be used within TeamOpeningProvider')
  return opening
}
