import { useSyncExternalStore } from 'react'
import { readTeamContentContext, subscribeTeamContent } from '../lib/team-content-context'

export const useTeamContentContext = () =>
  useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
