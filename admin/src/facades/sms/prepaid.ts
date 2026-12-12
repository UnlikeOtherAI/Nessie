import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { smsKeys } from './keys'

const PrepaidStatus = z.object({
  incoming: z.enum(['active', 'retired', 'reconciliation', 'unavailable']),
  outgoing: z.enum(['active', 'revoked', 'unavailable']),
  reservedCredits: z.string().nullable(),
  incomingRecovery: z.enum(['clear', 'pending', 'uncollected']).optional(),
})

/** Read current UOA authority; never persist or calculate a second credit balance. */
export const useSmsPrepaid = (teamId: string, numberId: string) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  return useQuery({
    queryKey: smsKeys.prepaid(context.generation, teamId, numberId),
    queryFn: async () => PrepaidStatus.parse(await api.get('/api/v1/comms/sms-administration/teams/'
      + encodeURIComponent(teamId) + '/numbers/' + encodeURIComponent(numberId) + '/prepaid')),
    retry: false,
  })
}
