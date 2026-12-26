import type { FamPerson, FamPersonColour } from '@nessie/family-ui'

import { useResolvedAvatarUrl, type AvatarSources } from '../../components/shared/UserAvatar'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useOptionalAuthSession } from '../../providers/auth-session-context'

/** A person's own picture inside their disc, or their initials in their colour while there is none. */
const Face = ({ initials, ...sources }: AvatarSources & { initials: string }) => {
  const url = useResolvedAvatarUrl(sources, useOptionalAuthSession()?.token ?? null)
  return url ? <img alt="" src={url} /> : initials
}

/** A family shares its surname, so the first letter of the name is what tells its people apart. */
const firstLetter = (name: string): string => [...name.trim()][0]?.toLocaleUpperCase() ?? ''

/** A person of the family as the design system draws them: one disc in their colour, everywhere. */
export const familyPerson = ({ colour, displayName, ...sources }: AvatarSources & {
  colour: FamPersonColour
  displayName: string | null
}): FamPerson => {
  const initials = firstLetter(userDisplayLabel(displayName))
  return {
    colour,
    initials,
    key: sources.userId ?? sources.uoaSub ?? displayName ?? initials,
    picture: <Face initials={initials} {...sources} />,
  }
}

/** The whole family, for what is everyone's. */
export const WHOLE_FAMILY: FamPerson = {
  colour: 'family',
  initials: '',
  key: 'family',
  picture: (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
      strokeWidth="1.9" viewBox="0 0 24 24">
      <path d="M4 11.2 12 4.5l8 6.7V19a1 1 0 0 1-1 1h-4.6v-5.2H9.6V20H5a1 1 0 0 1-1-1z" />
    </svg>
  ),
}
