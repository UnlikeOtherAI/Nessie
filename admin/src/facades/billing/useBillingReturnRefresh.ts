import type { OrganisationPurchaseStatus } from './organisation-types'
import type { BillingOrganisationOverviewV1 } from '@unlikeotherai/billing-statement-protocol'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useApiClient } from '../../providers/ApiClientProvider'
import { subscribeToAppForeground } from '../../lib/native-app-foreground'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { BILLING_HOSTED_OPENED_EVENT, openBillingHostedRedirect } from './hosted-navigation'
import {
  billingPurchaseStatusKey,
  useUoaBillingCapability,
} from './hooks'
import { billingOrganisationOverviewKey } from './organisation'
import { billingApiUrl, useBillingLocale } from './presentation'
import { readBillingPurchaseId } from '../../lib/billing-return-state'

// A finite return check tolerates delayed webhooks; a URL never proves payment.
const CHECK_DELAYS_MS = [0, 1500, 3000, 6000, 12000] as const
type RefreshStatus =
  | 'idle' | 'refreshing' | 'refreshed' | 'failed' | 'purchasePending' | 'purchaseResolved'
  | 'purchaseProjectionRefreshFailed'

export const useBillingReturnRefresh = (checkoutSerial: number | null) => {
  const capability = useUoaBillingCapability()
  const queryClient = useQueryClient()
  const apiClient = useApiClient()
  const context = useTeamContentContext()
  const locale = useBillingLocale()
  const scope = capability.data?.scope
  const presentationKey = JSON.stringify([
    context.generation,
    locale,
    scope?.userId ?? null,
    scope?.organisationId ?? null,
    scope?.teamId ?? null,
    scope?.tokenVersion ?? null,
  ])
  const [request, setRequest] = useState(0)
  const [statusState, setStatusState] = useState<{ key: string; value: RefreshStatus }>({ key: '', value: 'idle' })
  const [purchaseState, setPurchaseState] = useState<{
    key: string
    value: OrganisationPurchaseStatus
    openError?: unknown
  } | null>(null)
  const [nativeOpened, setNativeOpened] = useState(false)
  const [continuing, setContinuing] = useState<string | null>(null)
  const continueInFlight = useRef(false)
  const refetchCapability = capability.refetch
  const canManage = capability.isSuccess && capability.data.canManageBilling
  const purchaseId = checkoutSerial !== null || request > 0 ? readBillingPurchaseId() : null
  const statusKey = JSON.stringify([presentationKey, purchaseId])
  const setStatus = useCallback((value: RefreshStatus) => {
    setStatusState({ key: statusKey, value })
  }, [statusKey])
  const status = statusState.key === statusKey ? statusState.value : 'idle'
  const purchaseStatus = purchaseState?.key === statusKey ? purchaseState.value : null
  const continuation = purchaseStatus && ['open', 'requires_action', 'failed'].includes(purchaseStatus.state)
    ? purchaseStatus.continuation
    : undefined
  const canContinue = Boolean(continuation?.purchase_id && continuation.purchase_id === purchaseId)
  const continuePending = continuing === statusKey
  const continueError = purchaseState?.key === statusKey && !continuePending ? purchaseState.openError : null
  const refresh = useCallback(() => {
    if (!isCurrentTeamContent(context)) return
    setPurchaseState(null)
    setStatus('refreshing')
    void refetchCapability().then((result) => {
      if (!isCurrentTeamContent(context)) return
      if (result.isError) setStatus('failed')
      else setRequest((value) => value + 1)
    })
  }, [context, refetchCapability, setStatus])
  const continuePayment = useCallback(async () => {
    if (!purchaseState || !continuation || continuation.purchase_id !== purchaseId || continueInFlight.current
      || !isCurrentTeamContent(context)) return
    continueInFlight.current = true
    setContinuing(statusKey)
    let openError: unknown = null
    try {
      await openBillingHostedRedirect(continuation, context)
    } catch (error) {
      openError = error
    } finally {
      continueInFlight.current = false
      // A late opener result belongs only to the receipt that offered the action.
      if (isCurrentTeamContent(context)) {
        setContinuing(null)
        setPurchaseState(current => current === purchaseState ? { ...purchaseState, openError } : current)
      }
    }
  }, [context, continuation, purchaseId, purchaseState, statusKey])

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
    if (!scope || !canManage || (checkoutSerial === null && request === 0)) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    const refreshFunding = async () => {
      const refreshed = await queryClient.fetchQuery<BillingOrganisationOverviewV1>({
        queryKey: billingOrganisationOverviewKey(scope, locale),
        queryFn: () => apiClient.get(billingApiUrl('/api/v1/billing-platform/billing/overview', locale)),
        retry: false,
        staleTime: 0,
      })
      if (refreshed.sections.credits.state !== 'confirmed') {
        throw new Error('The confirmed organisation credit balance could not be refreshed.')
      }
    }
    const check = async () => {
      if (cancelled || !isCurrentTeamContent(context)) return
      setStatus('refreshing')
      try {
        if (purchaseId) {
          const queryKey = billingPurchaseStatusKey(scope, locale, purchaseId)
          const sourceStatus = await queryClient.fetchQuery<OrganisationPurchaseStatus>({
            queryKey,
            queryFn: () => apiClient.get(
              billingApiUrl(`/api/v1/billing-platform/billing/credits/purchase-status?purchase_id=${encodeURIComponent(purchaseId)}`, locale),
            ),
            retry: false,
            staleTime: 0,
          })
          if (cancelled || !isCurrentTeamContent(context)) return
          setPurchaseState({ key: statusKey, value: sourceStatus })
          if (!sourceStatus.awaiting_confirmation) {
            // Preserve the exact opaque reference so a later explicit check can
            // see an open, failed, or needs-review purchase progress elsewhere.
            try {
              await refreshFunding()
              if (!cancelled && isCurrentTeamContent(context)) setStatus('purchaseResolved')
            } catch {
              if (!cancelled && isCurrentTeamContent(context)) setStatus('purchaseProjectionRefreshFailed')
            }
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
        if (!cancelled && isCurrentTeamContent(context)) {
          setPurchaseState(null)
          setStatus('failed')
        }
      }
    }
    setPurchaseState(null)
    void check()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [apiClient, canManage, checkoutSerial, context, locale, presentationKey, purchaseId, statusKey,
    queryClient, request, scope, setStatus])

  return {
    purchaseStatus,
    canContinuePayment: canContinue,
    continuePayment,
    continuePaymentPending: continuePending,
    continuePaymentError: continueError,
    refresh,
    status: capability.isError && (checkoutSerial !== null || request > 0) ? 'failed' as const : status,
  }
}
