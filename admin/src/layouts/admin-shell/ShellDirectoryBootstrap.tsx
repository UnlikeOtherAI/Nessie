import { shellKeys } from '../../facades/realtime/shell-keys'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ShellDirectorySchema } from '@nessie/schemas'
import type { z } from 'zod'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useEventStream } from '../../facades/realtime/event-stream'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { agentKeys } from '../../facades/agents/keys'
import { channelKeys } from '../../facades/channels/keys'
import { projectKeys } from '../../facades/projects/keys'
import { teamKeys } from '../../facades/team/keys'
import { favoriteKeys } from '../../facades/favorites/keys'
import { personalAssistantKeys } from '../../facades/personal-assistant/keys'

type ShellDirectoryData = z.infer<typeof ShellDirectorySchema>

/** Seed canonical keys before their observers mount, including StrictMode remounts. */
export const ShellDirectoryBootstrap = ({ children }: { children: ReactNode }) => {
  const api = useApiClient()
  const client = useQueryClient()
  const content = useTeamContentContext()
  const [ready, setReady] = useState(false)
  const changedDuringRead = useRef(false)
  useEffect(() => {
    if (ready) return
    // A broken stream must not prevent REST recovery or hide the whole app.
    const timeout = window.setTimeout(() => setReady(true), 2_000)
    return () => window.clearTimeout(timeout)
  }, [ready])
  useEventStream({ enabled: true, onFrame: frame => {
    if (frame.event === 'realtime.cursor' || frame.event === 'realtime.ready') {
      setReady(true)
      if (frame.event === 'realtime.cursor' && client.getQueryData(shellKeys.directory(content.generation))) {
        // The stream recovered after the bounded REST-only startup. Its new
        // head cannot replay that interval, so reconcile the mounted readers.
        void client.invalidateQueries({ predicate: query => query.queryKey[0] !== shellKeys.all[0] },
          { cancelRefetch: false })
      }
    } else if (frame.event) changedDuringRead.current = true
  } })
  const key = shellKeys.directory(content.generation)
  const directory = useQuery<ShellDirectoryData>({
    queryKey: key,
    queryFn: async () => {
      changedDuringRead.current = false
      const data = await runInAdmittedTeamContent(content, () => api.get('/api/shell/directory', ShellDirectorySchema))
      client.setQueryData(channelKeys.all, data.channels)
      client.setQueryData(projectKeys.all, data.projects)
      client.setQueryData(teamKeys.all, data.teams)
      client.setQueryData(favoriteKeys.all, data.favorites)
      client.setQueryData(personalAssistantKeys.all, data.personalAssistant)
      client.setQueryData(agentKeys.identities, data.agentIdentities)
      // REST snapshots start after the head acknowledgement. If an event came
      // during those snapshots, observers re-read on mount rather than missing
      // a change in the interval before their own handlers attach.
      if (changedDuringRead.current) {
        for (const queryKey of [channelKeys.all, projectKeys.all, teamKeys.all,
          favoriteKeys.all, personalAssistantKeys.all, agentKeys.identities]) {
          void client.invalidateQueries({ queryKey, exact: true, refetchType: 'none' })
        }
      }
      return data
    },
    enabled: ready && content.key !== null && client.getQueryData(key) === undefined,
    staleTime: Infinity,
    retry: false,
  })
  // A failed composite falls back to the existing independent readers, each
  // retaining its own error and recovery UI. No synthetic partial authority.
  return directory.isPending ? null : children
}
