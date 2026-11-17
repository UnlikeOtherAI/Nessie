import { useQuery } from '@tanstack/react-query'
import { UserRecordSchema } from '@nessie/schemas'
import type { UserRecord } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useShellReadPolicy, useShellQuerySubscription } from '../realtime/shell-read-policy'
import { userKeys } from './keys'

const displayUsersSchema = UserRecordSchema.array()

/** Names and pictures only. Recipient and management surfaces use useUsers. */
export const useDisplayUsers = (enabled = true) => {
  const api = useApiClient()
  const policy = useShellReadPolicy()
  return useQuery<UserRecord[]>({
    ...useShellQuerySubscription(userKeys.display),
    queryKey: userKeys.display,
    queryFn: () => api.get('/api/users/display', displayUsersSchema),
    enabled: enabled && policy.directoryEnabled,
    staleTime: 30_000,
  })
}
