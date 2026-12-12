import { useMemo } from 'react'
import type { CommsEndpoint } from '@nessie/schemas'

import { useCustomerAuthorities } from '../comms-crm/hooks'
import { useCommsEndpoints } from './hooks'

export type CommsTeam = { id: string; name: string }

/**
 * A website chat becomes a Clients channel once Nessie has seen its code load
 * on an allowed website (the server stamps `activatedAt` then); until that,
 * it is set-up work, listed on Admin › Channels and in the setup guide's
 * first step, never in the Inbox menu.
 */
const isWaitingWebsiteChat = (endpoint: CommsEndpoint): boolean =>
  endpoint.provider === 'web' && endpoint.activatedAt === null && endpoint.status !== 'disconnected'

/**
 * The selected Clients team when it owns an account, with its name and CRM
 * configuration standing. The server scopes both reads to the selected team.
 */
export const useCommsTeams = () => {
  const endpoints = useCommsEndpoints()
  const authorities = useCustomerAuthorities()
  return useMemo(() => {
    const all = endpoints.data?.endpoints ?? []
    const owning = new Set(all.map((endpoint) => endpoint.teamId))
    const entitled = authorities.data?.teams ?? []
    return {
      teams: entitled
        .filter((team) => owning.has(team.id))
        .map((team): CommsTeam => ({ id: team.id, name: team.name })),
      canConfigureCrm: entitled.some((team) => team.canConfigure),
      endpoints: all.filter((endpoint) => !isWaitingWebsiteChat(endpoint)),
      /** Website chats created and not yet seen on a website. */
      waitingWebsiteChats: all.filter(isWaitingWebsiteChat),
      canAddChannel: (endpoints.data?.availableMailboxes.length ?? 0) > 0,
      isLoading: endpoints.isLoading || authorities.isLoading,
    }
  }, [authorities.data, authorities.isLoading, endpoints.data, endpoints.isLoading])
}
