import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { customerCommsKeys } from '../comms/keys'
import { connectedMailKeys } from '../mail/keys'
import { useApiQuery } from '../shared/api-hooks'
import { mailboxConnectionKeys } from './keys'

const state = z.object({ teamName: z.string(), canApprove: z.boolean(), requests: z.array(z.object({
  id: z.string(), address: z.string(), own: z.boolean(), verified: z.boolean(),
  sourceId: z.string().optional(), sourceKind: z.enum(['gmail', 'mailbox']).optional(),
})) })
export type PrivateMailSource = { id: string; kind: 'gmail' | 'mailbox'; address: string }
const reviewSchema = z.object({ teamId: z.string().uuid(), address: z.string(), revision: z.number(),
  canShare: z.boolean(), consent: z.array(z.enum(['gmail.read', 'gmail.send', 'gmail.compose'])).optional(), endpointId: z.string().uuid().nullable() })
type ShareReview = z.infer<typeof reviewSchema>

export const useMailboxShareReview = (source: PrivateMailSource, enabled: boolean) => {
  const kind = source.kind === 'gmail' ? 'google' : 'mailbox'
  return useApiQuery({
    queryKey: mailboxConnectionKeys.shareReview(kind, source.id),
    enabled,
    queryFn: (api) => api.get(`/api/v1/comms/mailbox-shares/${kind}/${encodeURIComponent(source.id)}`, reviewSchema),
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

type Change = { action: 'stage'; source: PrivateMailSource; password: string }
  | { action: 'verify' | 'approve' | 'cancel'; id: string }
  | { action: 'google'; id: string; review: ShareReview }

export const useMailboxShares = () =>
  useApiQuery({
    queryKey: mailboxConnectionKeys.shares,
    queryFn: (api) => api.get('/api/v1/comms/mailbox-shares', state),
    staleTime: 0,
    refetchOnWindowFocus: true,
  })

export const useChangeMailboxShare = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ gcTime: 0, mutationFn: async (input: Change) => {
    if (input.action === 'google') {
      const { teamId, address, revision } = input.review
      return api.post<{ endpointId: string }>(`/api/v1/comms/mailbox-shares/google/${encodeURIComponent(input.id)}`,
        { teamId, address, revision, shareExistingAndFutureMail: true })
    }
    if (input.action === 'approve') {
      return api.post<{ endpointId: string }>(`/api/v1/comms/mailbox-shares/${encodeURIComponent(input.id)}/approve`, {})
    }
    if (input.action === 'stage') {
      await api.post('/api/v1/comms/mailbox-shares', { id: input.source.id, kind: input.source.kind,
        password: input.password, shareExistingAndFutureMail: true })
    } else await api.post(`/api/v1/comms/mailbox-shares/${input.id}/${input.action}`, {})
  }, onSuccess: () => Promise.all([
    cache.invalidateQueries({ queryKey: mailboxConnectionKeys.shares }),
    cache.invalidateQueries({ queryKey: mailboxConnectionKeys.list }),
    cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() }),
    cache.invalidateQueries({ queryKey: customerCommsKeys.all }),
  ]) })
}
