import { useQuery } from '@tanstack/react-query'
import { CommsCustomerFieldsResponseSchema, type CommsCustomerKey } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { commsCrmKeys } from './keys'

/** Schema access may be refused independently of reading the base CRM record. */
export const useCustomerFields = (key: CommsCustomerKey | null, enabled: boolean) => {
  const api = useApiClient()
  const { me } = useAuthSession()
  const path = key ? `/api/comms/customers/${key.provider}/${encodeURIComponent(key.teamId)}`
    + `/${encodeURIComponent(key.recordId)}/fields` : ''
  return useQuery({
    queryKey: commsCrmKeys.fields(me?.user.id, me?.context.organizationId, key),
    queryFn: async () => CommsCustomerFieldsResponseSchema.parse(await api.get(
      path,
    )),
    enabled: enabled && me !== null && key !== null,
    placeholderData: undefined,
    gcTime: 0,
    retry: false,
  })
}
