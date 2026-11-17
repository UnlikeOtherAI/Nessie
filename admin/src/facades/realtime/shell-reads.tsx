import { createCoalescedQueryRefresh } from './coalesced-refresh'
import { seedCompositeMember } from '../composite-cache'
import { ShellReadPolicyContext } from './shell-read-policy'
import { seedShellAttention, type ShellAttention } from './shell-attention-cache'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { userKeys } from '../users/keys'
import { integratedProductsKey } from '../integrations/keys'
import { shellKeys } from './shell-keys'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ShellDirectorySchema } from '@nessie/schemas'
import type { z } from 'zod'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useEventStream } from './event-stream'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { agentKeys } from '../agents/keys'
import { channelKeys } from '../channels/keys'
import { projectKeys } from '../projects/keys'
import { teamKeys } from '../team/keys'
import { favoriteKeys } from '../favorites/keys'
import { personalAssistantKeys } from '../personal-assistant/keys'

type ShellDirectoryData = z.infer<typeof ShellDirectorySchema>

/** Seed canonical keys before their observers mount, including StrictMode remounts. */
export const ShellReadsProvider = ({ children, sessionClient }: {
  children: ReactNode; sessionClient: QueryClient
}) => {
  const { me } = useAuthSession()
  const api = useApiClient()
  const client = useQueryClient()
  const content = useTeamContentContext()
  const [ready, setReady] = useState(false)
  const changedDuringRead = useRef(false)
  const eventRevision = useRef(0)
  const reconcile = useMemo(() => createCoalescedQueryRefresh(client, {
    predicate: query => query.queryKey[0] !== shellKeys.all[0],
  }), [client])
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
    } else if (frame.event) {
      changedDuringRead.current = true
      eventRevision.current += 1
    }
  } })
  const key = shellKeys.directory(content.generation)
  const directory = useQuery<ShellDirectoryData>({
    queryKey: key,
    queryFn: async () => {
      changedDuringRead.current = false
      const data = await runInAdmittedTeamContent(content, () => api.get('/api/shell/directory', ShellDirectorySchema))
      const members = [
        [userKeys.display, 'people'], [agentKeys.retired(content.generation), 'retiredAgentIds'],
        [channelKeys.all, 'channels'], [projectKeys.all, 'projects'], [teamKeys.all, 'teams'],
        [favoriteKeys.all, 'favorites'], [personalAssistantKeys.all, 'personalAssistant'],
        [agentKeys.identities, 'agentIdentities'],
      ] as const
      for (const [queryKey, member] of members) seedCompositeMember(client, queryKey, data, member)
      if (me) seedCompositeMember(client, integratedProductsKey({ userId: me.user.id,
        organizationId: me.context.organizationId,
        teamId: me.context.teamId, isOrganizationAdmin: me.user.roleIds.some(role => role === 'owner' || role === 'admin')
      }), data, 'products')
      // REST snapshots start after the head acknowledgement. If an event came
      // during those snapshots, observers re-read on mount rather than missing
      // a change in the interval before their own handlers attach.
      if (changedDuringRead.current) {
        for (const [queryKey] of members) {
          void client.invalidateQueries({ queryKey, exact: true, refetchType: 'none' })
        }
      }
      return data
    },
    enabled: ready && content.key !== null && client.getQueryData(key) === undefined,
    staleTime: Infinity,
    retry: false,
  })
  useEffect(() => () => { sessionClient.setQueryData(shellKeys.carrier, false) }, [sessionClient])
  const attention = useQuery<ShellAttention>({
    queryKey: shellKeys.attention(content.generation),
    queryFn: async () => {
      const revision = eventRevision.current
      const data = await runInAdmittedTeamContent(content, () => api.get<ShellAttention>('/api/shell/attention'))
      seedShellAttention(client, sessionClient, data)
      sessionClient.setQueryData(shellKeys.carrier, true)
      if (eventRevision.current !== revision) reconcile()
      return data
    },
    enabled: ready && content.key !== null,
    staleTime: 60_000, retry: false,
    refetchInterval: 60_000, refetchIntervalInBackground: false, refetchOnWindowFocus: false,
  })
  useEffect(() => {
    if (attention.isError) sessionClient.setQueryData(shellKeys.carrier, false)
  }, [attention.isError, sessionClient])
  // A failed composite falls back to the existing independent readers, each
  // retaining its own error and recovery UI. No synthetic partial authority.
  return <ShellReadPolicyContext.Provider value={{
    directoryEnabled: !directory.isPending,
    attentionEnabled: !attention.isPending && attention.data?.billingAccess?.access.allowed !== false,
    attentionPolling: !attention.isSuccess,
  }}>{children}</ShellReadPolicyContext.Provider>
}
