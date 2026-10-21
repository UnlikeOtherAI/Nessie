import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'

const Call = z.object({ id: z.string(), direction: z.string(), fromNumber: z.string(),
  toNumber: z.string(), status: z.string(), billingState: z.string(),
  dispatchState: z.string(), createdAt: z.string(), answeredAt: z.string().nullable(),
  endedAt: z.string().nullable(), agentId: z.string().nullable() })
const Calls = z.object({ calls: z.array(Call) })
const Created = z.object({ id: z.string(), state: z.string() })
const Ended = z.object({ id: z.string(), status: z.string() })

export type TelephoneCall = z.infer<typeof Call>

export const useTelephoneCalls = (enabled: boolean) => {
  const client = useApiClient()
  const content = useTeamContentContext()
  return useQuery({ enabled: enabled && content.key !== null,
    queryKey: ['telephone-calls', content.generation],
    queryFn: () => runInAdmittedTeamContent(content,
      () => client.get('/api/voice/telephone/calls', Calls)),
    refetchInterval: query => query.state.data?.calls.some(call =>
      !call.endedAt && !['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(call.status))
      ? 5_000 : false,
  })
}

export const useStartTelephoneCall = () => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (body: { numberId: string; to: string; idempotencyKey: string }) =>
      client.post('/api/voice/telephone/calls', body, undefined, Created),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['telephone-calls', content.generation] }),
  })
}

export const useEndTelephoneCall = () => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (callId: string) => client.post(`/api/voice/telephone/calls/${callId}/end`,
      {}, undefined, Ended),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['telephone-calls', content.generation] }),
  })
}
