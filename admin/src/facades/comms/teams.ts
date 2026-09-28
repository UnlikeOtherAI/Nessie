import { useMemo } from 'react'

import { useCustomerAuthorities } from '../comms-crm/hooks'
import { useCommsEndpoints } from './hooks'

export type CommsTeam = { id: string; name: string }

/**
 * The Clients teams the reader may see — the entitled teams that own at least
 * one Clients account — with their names, and whether the reader may change
 * any team's CRM settings. Both reads are entitlement-scoped on the server;
 * nothing here narrows by the session's active team.
 */
export const useCommsTeams = () => {
  const endpoints = useCommsEndpoints()
  const authorities = useCustomerAuthorities()
  return useMemo(() => {
    const owning = new Set((endpoints.data?.endpoints ?? []).map((endpoint) => endpoint.teamId))
    const entitled = authorities.data?.teams ?? []
    return {
      teams: entitled
        .filter((team) => owning.has(team.id))
        .map((team): CommsTeam => ({ id: team.id, name: team.name })),
      canConfigureCrm: entitled.some((team) => team.canConfigure),
      endpoints: endpoints.data?.endpoints ?? [],
      canAddChannel: (endpoints.data?.availableMailboxes.length ?? 0) > 0,
      isLoading: endpoints.isLoading || authorities.isLoading,
    }
  }, [authorities.data, authorities.isLoading, endpoints.data, endpoints.isLoading])
}
