import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { customerCommsKeys } from '../comms/keys'
import { connectedMailKeys } from '../mail/keys'
import { mailboxConnectionKeys } from './keys'

const state = z.object({ teamName: z.string(), canApprove: z.boolean(), requests: z.array(z.object({
  id: z.string(), address: z.string(), own: z.boolean(), verified: z.boolean(),
  sourceId: z.string().optional(), sourceKind: z.enum(['gmail', 'mailbox']).optional(),
})) })
export type PrivateMailSource = { id: string; kind: 'gmail' | 'mailbox'; address: string }
type Change = { action: 'stage'; source: PrivateMailSource; password: string }
  | { action: 'verify' | 'approve' | 'cancel'; id: string }

export const useMailboxShares = () => {
  const api = useApiClient()
  return useQuery({ queryKey: mailboxConnectionKeys.shares, queryFn: () => api.get('/api/mailbox-shares', state),
    staleTime: 0, refetchOnWindowFocus: true })
}

export const useChangeMailboxShare = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ gcTime: 0, mutationFn: async (input: Change) => {
    if (input.action === 'stage') {
      await api.post('/api/mailbox-shares', { id: input.source.id, kind: input.source.kind,
        password: input.password, shareExistingAndFutureMail: true })
    } else await api.post(`/api/mailbox-shares/${input.id}/${input.action}`, {})
  }, onSuccess: () => Promise.all([
    cache.invalidateQueries({ queryKey: mailboxConnectionKeys.list }),
    cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() }),
    cache.invalidateQueries({ queryKey: customerCommsKeys.all }),
  ]) })
}
