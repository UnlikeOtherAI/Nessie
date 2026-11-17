import { parseTeamInterface, type MeResponse, type TeamInterface } from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/**
 * The selected team's interface, `work` or `family`, read from the session's
 * own `/me` context. It is known whenever the session is, so the theme
 * boundary applies it with the appearance, before first content paint.
 *
 * The live `/me` is not schema-parsed on this side, so an older server's
 * answer without the field also reads as `work` here.
 */
export const selectedTeamInterface = (
  me: { context: Partial<Pick<MeResponse['context'], 'teamInterface'>> } | null | undefined,
): TeamInterface => parseTeamInterface(me?.context.teamInterface)

/** The selected team's interface; `work` while signed out. */
export const useTeamInterface = (): TeamInterface => selectedTeamInterface(useAuthSession().me)
