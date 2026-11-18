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

/**
 * Whether the session's team is of the other app (docs/standards/team-hosts.md,
 * "Two apps, one sign-in"): its sign-in ended in a team this app does not
 * show, so the app opens one of its own teams or asks for one to be made, and
 * mounts nothing of that team.
 */
export const sessionOutsideApp = (
  me: { context: Partial<Pick<MeResponse['context'], 'outsideApp'>> } | null | undefined,
): boolean => me?.context.outsideApp === true

/** The app the session belongs to, `work` or `family`; an older server's answer reads as work. */
export const sessionApp = (
  me: { session: Partial<Pick<MeResponse['session'], 'interface'>> } | null | undefined,
): TeamInterface => parseTeamInterface(me?.session.interface)
