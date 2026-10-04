import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribeToAppForeground } from '../../lib/native-app-foreground'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { BILLING_HOSTED_OPENED_EVENT } from './hosted-navigation'
import { billingCreditsKey, billingRecurringAddonsKey, billingStatementKey, useUoaBillingCapability } from './hooks'

// A finite return check tolerates delayed webhooks; a URL never proves payment.
const CHECK_DELAYS_MS = [0, 1500, 3000, 6000, 12000] as const

export const useBillingReturnRefresh = (checkoutSerial: number | null) => {
  const capability = useUoaBillingCapability()
  const queryClient = useQueryClient()
  const context = useRef(readTeamContentContext()).current
  const nativeOpened = useRef(false)
  const [request, setRequest] = useState(0)
  const [status, setStatus] = useState<'idle' | 'refreshing' | 'refreshed' | 'failed'>('idle')
  const refetchCapability = capability.refetch
  const refresh = useCallback(() => {
    if (!isCurrentTeamContent(context)) return
    void refetchCapability().then((result) => {
      if (!isCurrentTeamContent(context)) return
      if (result.isError) setStatus('failed')
      else setRequest((value) => value + 1)
    })
  }, [context, refetchCapability])
  const scope = capability.data?.scope
  const canReadStatement = capability.data?.canReadStatement === true

  useEffect(() => {
    const opened = () => { nativeOpened.current = true }
    window.addEventListener(BILLING_HOSTED_OPENED_EVENT, opened)
    const unsubscribe = subscribeToAppForeground(() => {
      if (!nativeOpened.current) return
      nativeOpened.current = false
      refresh()
    })
    return () => {
      window.removeEventListener(BILLING_HOSTED_OPENED_EVENT, opened)
      unsubscribe()
    }
  }, [refresh])

  useEffect(() => {
    // Do not consume the return before the exact authorized billing scope exists.
    if (!scope || (checkoutSerial === null && request === 0)) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    const check = async () => {
      if (cancelled || !isCurrentTeamContent(context)) return
      setStatus('refreshing')
      const keys = [billingCreditsKey(scope), billingRecurringAddonsKey(scope),
        ...(canReadStatement ? [billingStatementKey(scope)] : [])]
      try {
        await Promise.all(keys.map((queryKey) => queryClient.refetchQueries(
          { exact: true, queryKey, type: 'all' }, { throwOnError: true },
        )))
        if (cancelled || !isCurrentTeamContent(context)) return
        attempt += 1
        if (attempt < CHECK_DELAYS_MS.length) timer = setTimeout(() => { void check() }, CHECK_DELAYS_MS[attempt])
        else setStatus('refreshed')
      } catch {
        if (!cancelled && isCurrentTeamContent(context)) setStatus('failed')
      }
    }
    void check()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [canReadStatement, checkoutSerial, context, queryClient, request, scope])

  return { refresh, status: capability.isError ? 'failed' as const : status }
}
