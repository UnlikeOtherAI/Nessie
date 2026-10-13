import { useQueryClient } from '@tanstack/react-query'
import type { StorageReadV1, StorageMandateResultV1, StorageRecoveryResultV1 } from '@unlikeotherai/billing-statement-protocol'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { companyStorageKeys, productAccessKeys } from './keys'
import { useCompanyManagerRead } from './company-manager-read'
import { billingApiUrl, useBillingLocale } from './presentation'
import { openBillingHostedRedirect } from './hosted-navigation'

export const useUoaCompanyStorage = () => useCompanyManagerRead<StorageReadV1>(
  '/api/billing/storage', companyStorageKeys.scope)

export const useUoaCompanyStorageActions = () => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: companyStorageKeys.all })
    void queryClient.invalidateQueries({ queryKey: productAccessKeys.all })
  }
  const setup = useMutation({ mutationFn: async (input: { catalogId: string;
    consentVersion: 'company-storage-auto-expansion-v1'; accepted: true }) => {
    const result = await api.post<StorageMandateResultV1>(billingApiUrl('/api/billing/storage/setup', locale), input)
    if (result.state === 'open') await openBillingHostedRedirect({ redirect_url: result.url }, context)
    return result
  }, onSuccess: refresh })
  const recover = useMutation({ mutationFn: (expansionId: string) => api.post<StorageRecoveryResultV1>(
    billingApiUrl('/api/billing/storage/recover', locale), { expansionId }), onSuccess: refresh })
  return { setup, recover }
}
