import { useQueryClient } from '@tanstack/react-query'
import type { SeatPlansReadV1, SeatCheckoutResultV1 } from '@unlikeotherai/billing-statement-protocol'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useCompanyManagerRead } from './company-manager-read'
import { companySeatsKeys, productAccessKeys } from './keys'
import { billingApiUrl, useBillingLocale } from './presentation'
import { openBillingHostedRedirect } from './hosted-navigation'

export const useUoaCompanySeats = () => useCompanyManagerRead<SeatPlansReadV1>(
  '/api/billing/seats', companySeatsKeys.scope)

export const useUoaCompanySeatCheckout = () => {
  const api = useApiClient()
  const locale = useBillingLocale()
  const context = useTeamContentContext()
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: async (input: { offerId: string;
    termsVersion: 'company-standard-seat-v1'; accepted: true }) => {
    const result = await api.post<SeatCheckoutResultV1>(billingApiUrl('/api/billing/seats/checkout', locale), input)
    await openBillingHostedRedirect({ redirect_url: result.url }, context)
    return result
  }, onSuccess: () => {
    void queryClient.invalidateQueries({ queryKey: companySeatsKeys.all })
    void queryClient.invalidateQueries({ queryKey: productAccessKeys.all })
  } })
}
