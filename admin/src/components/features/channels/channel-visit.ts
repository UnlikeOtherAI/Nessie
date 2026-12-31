import { readTeamContentContext, type TeamContentContext } from '../../../lib/team-content-context'

/**
 * A phone can unmount the preceding screen. Remember its selection for Back
 * in this tab only. A new team or session never reads the old selections.
 */
export const createChannelVisitMemory = <T>() => {
  const teams = new WeakMap<TeamContentContext, Map<string, T>>()
  return {
    get: (key: string) => teams.get(readTeamContentContext())?.get(key),
    forget: (key: string) => teams.get(readTeamContentContext())?.delete(key),
    remember: (key: string, value: T) => {
      const team = readTeamContentContext()
      const entries = teams.get(team) ?? new Map<string, T>()
      entries.delete(key)
      entries.set(key, value)
      if (entries.size > 20) entries.delete(entries.keys().next().value as string)
      teams.set(team, entries)
    },
  }
}
