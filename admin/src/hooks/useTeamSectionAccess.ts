import type { ConfigurableTeamSection } from '@nessie/schemas'
import { useAuthSession } from '../providers/AuthSessionProvider'

/** A document or conversation can be readable even when its agent's or project's page is not. */
export const useTeamSectionAccess = (section: ConfigurableTeamSection): boolean => {
  const { me } = useAuthSession()
  return Boolean(me && me.context.teamInterface !== 'family'
    && (!me.context.allowedSections || me.context.allowedSections.includes(section)))
}
