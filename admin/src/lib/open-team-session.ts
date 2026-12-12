import { AuthSessionApiError, type SessionPayload } from '@nessie/client-core'

// A team UOA cannot open from this sign-in, or an ended sign-in, is refused
// and recovered below in the browser. UOA busy for a moment is retried once;
// if it still cannot answer, the switch falls back to the ordinary path, so a
// failure here is never worse than switching was before.
export const openTeamSession = async (
  open: () => Promise<SessionPayload>, isCurrent: () => boolean,
): Promise<SessionPayload | null> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await open()
    } catch (error) {
      const code = error instanceof AuthSessionApiError ? error.code : undefined
      if (code === 'TEAM_SESSION_OWN_TEAM') return null
      const transient = code === 'TEAM_SWITCH_UNAVAILABLE' || code === 'TEAM_SWITCH_CONFLICT'
      if (!transient || !isCurrent()) throw error
      if (attempt > 0) return null
      await new Promise((resolve) => setTimeout(resolve, 1_500))
    }
  }
}
