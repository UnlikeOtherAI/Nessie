import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import type { BillingCreditPurchaseStatusV1 } from '@unlikeotherai/billing-statement-protocol'
import { useApiClient } from '../../providers/ApiClientProvider'
import { subscribeToAppForeground } from '../../lib/native-app-foreground'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { BILLING_HOSTED_OPENED_EVENT } from './hosted-navigation'
import {
  billingCreditsKey,
  billingPurchaseStatusKey,
  billingRecurringAddonsKey,
  billingStatementKey,
  useUoaBillingCapability,
} from './hooks'
import { billingApiUrl, useBillingLocale } from './presentation'
import { clearBillingPurchaseId, readBillingPurchaseId } from '../../navigation/billing-return'

// A finite return check tolerates delayed webhooks; a URL never proves payment.
const CHECK_DELAYS_MS = [0, 1500, 3000, 6000, 12000] as const

export const useBillingReturnRefresh = (checkoutSerial: number | null) => {
  const capability = useUoaBillingCapability()
  const queryClient = useQueryClient()
  const apiClient = useApiClient()
  const context = useTeamContentContext()
  const locale = useBillingLocale()
  const [request, setRequest] = useState(0)
  const [status, setStatus] = useState<
    'idle' | 'refreshing' | 'refreshed' | 'failed' | 'purchasePending' | 'purchaseResolved'
  >('idle')
  const [purchaseStatus, setPurchaseStatus] = useState<BillingCreditPurchaseStatusV1 | null>(null)
  const [resolvedPurchaseId, setResolvedPurchaseId] = useState<string | null>(null)
  const [nativeOpened, setNativeOpened] = useState(false)
  const refetchCapability = capability.refetch
  const refresh = useCallback(() => {
    if (!isCurrentTeamContent(context)) return
    setStatus('refreshing')
    void refetchCapability().then((result) => {
      if (!isCurrentTeamContent(context)) return
      if (result.isError) setStatus('failed')
      else setRequest((value) => value + 1)
    })
  }, [context, refetchCapability])
  const scope = capability.data?.scope
  const canReadStatement = capability.data?.canReadStatement === true
  const purchaseId = checkoutSerial !== null || request > 0 ? readBillingPurchaseId() : null

  useEffect(() => {
    const opened = () => setNativeOpened(true)
    window.addEventListener(BILLING_HOSTED_OPENED_EVENT, opened)
    const unsubscribe = subscribeToAppForeground(() => {
      if (!nativeOpened) return
      setNativeOpened(false)
      refresh()
    })
    return () => {
      window.removeEventListener(BILLING_HOSTED_OPENED_EVENT, opened)
      unsubscribe()
    }
  }, [nativeOpened, refresh])

  useEffect(() => {
    // Do not consume the return before the exact authorized billing scope exists.
    if (!scope || (checkoutSerial === null && request === 0)) return
    if (!purchaseId && resolvedPurchaseId) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    const keys = [billingCreditsKey(scope, locale), billingRecurringAddonsKey(scope, locale),
      ...(canReadStatement ? [billingStatementKey(scope, locale)] : [])]
    const refreshFunding = async () => {
      await Promise.all(keys.map((queryKey) => queryClient.refetchQueries(
        { exact: true, queryKey, type: 'all' }, { throwOnError: true },
      )))
    }
    const check = async () => {
      if (cancelled || !isCurrentTeamContent(context)) return
      setStatus('refreshing')
      try {
        if (purchaseId) {
          const statusKey = billingPurchaseStatusKey(scope, locale, purchaseId)
          const sourceStatus = await queryClient.fetchQuery<BillingCreditPurchaseStatusV1>({
            queryKey: statusKey,
            queryFn: () => apiClient.get(
              billingApiUrl(`/api/billing/credits/purchase-status?purchase_id=${encodeURIComponent(purchaseId)}`, locale),
            ),
            staleTime: 0,
          })
          if (cancelled || !isCurrentTeamContent(context)) return
          setPurchaseStatus(sourceStatus)
          if (!sourceStatus.awaiting_confirmation) {
            clearBillingPurchaseId()
            setResolvedPurchaseId(purchaseId)
            await refreshFunding()
            if (!cancelled && isCurrentTeamContent(context)) setStatus('purchaseResolved')
            return
          }
          attempt += 1
          if (attempt < CHECK_DELAYS_MS.length) {
            timer = setTimeout(() => { void check() }, CHECK_DELAYS_MS[attempt])
          } else {
            setStatus('purchasePending')
          }
          return
        }
        await refreshFunding()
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
  }, [apiClient, canReadStatement, checkoutSerial, context, locale, purchaseId,
    queryClient, request, resolvedPurchaseId, scope])

  return {
    purchaseStatus,
    refresh,
    status: capability.isError ? 'failed' as const : status,
  }
}
