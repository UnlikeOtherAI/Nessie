import { useCallback, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent } from '../../lib/team-content-context'
import { subscribeToAppForeground } from '../../lib/native-app-foreground'
import { openExternalAuthorizationUrl } from '../../lib/open-external-url'
import { SmsActionResultSchema } from './contracts'
import { smsKeys } from './keys'

/** States in which the payment can still settle without anyone pressing anything. */
const settling = new Set(['payment_required', 'payment_pending'])

/**
 * Status checks never acquire a number. While the screen is showing an unsettled payment it is checked every
 * four seconds (a hidden tab is not polled), and `complete` is the one call that buys the number once paid.
 */
export const useSmsNumberPayment = (operationId: string, active = true) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const context = useTeamContentContext()
  const path = '/api/sms/operations/' + encodeURIComponent(operationId)
  const queryKey = smsKeys.payment(context.generation, operationId)
  const query = useQuery({ queryKey, enabled: active, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => SmsActionResultSchema.parse(await api.post(path + '/payment-status', {})),
    refetchInterval: (query) => active && query.state.data?.state === 'awaiting_payment'
      && settling.has(query.state.data.paymentState ?? '') ? 4000 : false,
  })
  const refetch = query.refetch
  const refresh = useCallback(() => { void refetch() }, [refetch])
  useEffect(() => {
    if (!active) return
    return subscribeToAppForeground(refresh)
  }, [active, refresh])
  const openPayment = useMutation({
    onError: () => undefined, // NumberPayment owns the persistent inline error.
    mutationFn: async () => {
      const result = SmsActionResultSchema.parse(await api.post(path + '/payment-status', {}))
      assertCurrentTeamContent(context)
      cache.setQueryData(queryKey, result)
      if (result.state !== 'awaiting_payment' || !result.checkoutUrl || result.paymentState !== 'payment_required') return result
      // The server pins the provider's HTTPS checkout host before this response.
      const opened = await openExternalAuthorizationUrl(result.checkoutUrl, { requireMobileAcknowledgement: true })
      assertCurrentTeamContent(context)
      if (opened === 'browser') window.location.assign(result.checkoutUrl)
      return result
    },
  })
  const complete = useMutation({
    onError: () => undefined,
    mutationFn: async () => SmsActionResultSchema.parse(await api.post(path + '/continue', {})),
    onSuccess: (result) => { cache.setQueryData(queryKey, result) },
    onSettled: async () => { await cache.invalidateQueries({ queryKey: smsKeys.all }) },
  })
  const cancel = useMutation({
    onError: () => undefined,
    mutationFn: async () => SmsActionResultSchema.parse(await api.post(path + '/cancel-payment', {})),
    onSuccess: (result) => { cache.setQueryData(queryKey, result) },
    onSettled: async () => { await cache.invalidateQueries({ queryKey: smsKeys.all }) },
  })
  return { query, refresh, openPayment, complete, cancel }
}
