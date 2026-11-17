import { useQuery } from '@tanstack/react-query'
import { useSessionQueryClient } from '../../providers/session-query-client'
import { shellKeys } from './shell-keys'

/** The session's fallback polls stop only while an attention owner is mounted and succeeding. */
export const useShellAttentionCarrier = (): boolean => {
  const client = useSessionQueryClient()
  return useQuery({ queryKey: shellKeys.carrier, initialData: false, enabled: false,
    queryFn: () => false, staleTime: Infinity, gcTime: Infinity }, client).data
}
