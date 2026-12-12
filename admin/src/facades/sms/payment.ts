import { useCallback, useEffect, useRef } from 'react'
import { skipToken, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent } from '../../lib/team-content-context'
import { subscribeToAppForeground } from '../../lib/native-app-foreground'
import { openExternalAuthorizationUrl } from '../../lib/open-external-url'
import { SmsActionResultSchema } from './contracts'
import { smsKeys } from './keys'

type PaymentResult = { state?: string; paymentState?: string; checkoutUrl?: string | null }
/**
 * Billing has accepted the number but its secure payment page is not readable yet. Right after a purchase began in
 * this session that is a short wait, not an interruption.
 */
export const smsPaymentPreparing = (result: PaymentResult | undefined): boolean =>
  result?.state === 'payment_not_started'
  || (result?.state === 'awaiting_payment' && result.paymentState === 'payment_required' && !result.checkoutUrl)

/**
 * Settled: added, or ended without a number. A cancellation still being processed is not, but asking for its
 * status does not move it on; asking to cancel again does.
 */
const settled = (result: PaymentResult | undefined) => result?.state === 'succeeded' || result?.state === 'cancelled'
  || (result?.state === 'failed' && result.paymentState === 'ended')

/** Waiting for the person to press, not for billing: a resumed attempt whose payment page has not started. */
const awaitingPress = (result: PaymentResult | undefined, preparing: boolean) =>
  result?.state === 'payment_not_started' && !preparing

/**
 * Status checks never acquire a number. While the screen is showing a payment that has not settled, its status
 * refreshes by itself every four seconds (a hidden tab is not polled), and a cancellation being processed is asked
 * again on the same interval, so nothing on screen needs a Check status. `complete` is the one call that buys the
 * number once paid.
 */
export const useSmsNumberPayment = (operationId: string, active = true, { preparing = false } = {}) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const context = useTeamContentContext()
  const path = '/api/v1/comms/sms-administration/operations/' + encodeURIComponent(operationId)
  const queryKey = smsKeys.payment(context.generation, operationId)
  // `staleTime`: a payment the purchase itself answered is shown as it came, not read again at once.
  const query = useQuery({ queryKey, enabled: active, retry: false, refetchOnWindowFocus: false, staleTime: 4000,
    queryFn: async () => SmsActionResultSchema.parse(await api.post(path + '/payment-status', {})),
    refetchInterval: (query) => active && !settled(query.state.data)
      && query.state.data?.state !== 'payment_cancellation_pending' && !awaitingPress(query.state.data, preparing)
      ? 4000 : false,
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
  const cancelling = query.data?.state === 'payment_cancellation_pending'
  const askAgain = useRef(cancel.mutate)
  askAgain.current = cancel.mutate
  useEffect(() => {
    if (!active || !cancelling || cancel.isPending || cancel.isError) return
    const timer = window.setTimeout(() => askAgain.current(), 4000)
    return () => window.clearTimeout(timer)
  }, [active, cancelling, cancel.isPending, cancel.isError])
  return { query, refresh, openPayment, complete, cancel }
}

/**
 * The monthly price a set of number payments was begun at, read from what their own status checks already hold;
 * it reads nothing itself. Every number bought together was bought at one price.
 */
export const useSmsPaymentsQuote = (operationIds: string[]) => {
  const context = useTeamContentContext()
  const results = useQueries({ queries: operationIds.map((operationId) => ({
    queryKey: smsKeys.payment(context.generation, operationId), queryFn: skipToken,
  })) })
  return results.map((result) => SmsActionResultSchema.safeParse(result.data).data?.paymentQuote)
    .find((quote) => quote !== undefined) ?? null
}
