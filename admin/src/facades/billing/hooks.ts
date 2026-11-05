import type { RefObject } from 'react'
import { useQuery,
  useQueryClient, } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  BillingCancellationConfirmRequest,
  BillingCancellationConfirmationV1,
  BillingCancellationPreviewV1,
  BillingCreditsV1,
  BillingCustomerLocale,
  BillingHostedRedirectResponse,
  BillingRecurringAddonCancellationConfirmationV1,
  BillingRecurringAddonCancellationPreviewV1,
  BillingRecurringAddonsV1,
  BillingStatementV2,
} from '@unlikeotherai/billing-statement-protocol'
import type {
  MeResponse,
  UoaBillingCapability,
  UoaBillingFundingRequestResult,
} from '@nessie/schemas'
import { billingKeys } from './keys'
import { openBillingHostedRedirect } from './hosted-navigation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { billingApiUrl, useBillingLocale } from './presentation'

type BillingSessionScope = {
  organizationId: string
  sessionId: string
  teamId: string
  userId: string
}

const billingSessionScope = (
  me: MeResponse | null,
): BillingSessionScope | null => me ? {
  organizationId: me.context.organizationId,
  sessionId: me.session.sessionId,
  teamId: me.context.teamId,
  userId: me.user.id,
} : null

export const billingCapabilityKey = (scope: BillingSessionScope | null) => [
  ...billingKeys.capability,
  scope?.userId ?? 'anonymous',
  scope?.organizationId ?? 'no-organization',
  scope?.teamId ?? 'no-team',
  scope?.sessionId ?? 'no-session',
] as const

export const billingCreditsKey = (
  scope: UoaBillingCapability['scope'], locale: BillingCustomerLocale,
) => [
  ...billingKeys.credits,
  scope.userId,
  scope.organisationId,
  scope.teamId,
  scope.tokenVersion,
  locale,
] as const

export const billingRecurringAddonsKey = (
  scope: UoaBillingCapability['scope'],
  locale: BillingCustomerLocale,
) => [
  ...billingKeys.recurringAddons,
  scope.userId,
  scope.organisationId,
  scope.teamId,
  scope.tokenVersion,
  locale,
] as const

export const billingStatementKey = (
  scope: UoaBillingCapability['scope'], locale: BillingCustomerLocale,
) => [
  ...billingKeys.statement,
  scope.userId,
  scope.organisationId,
  scope.teamId,
  scope.tokenVersion,
  locale,
] as const

export const billingPurchaseStatusKey = (
  scope: UoaBillingCapability['scope'],
  locale: BillingCustomerLocale,
  purchaseId: string,
) => [
  ...billingKeys.purchaseStatus,
  scope.userId,
  scope.organisationId,
  scope.teamId,
  scope.tokenVersion,
  locale,
  purchaseId,
] as const

export const BILLING_CAPABILITY_STALE_MS = 60_000

/**
 * Fetches UOA's role projection before any billing data. Its result is part of
 * every billing cache key, preventing one team's manager projection from being
 * reused after another active-team switch.
 */
export const useUoaBillingCapability = (options: {
  uoaSessionOnly?: boolean
  pollForAttention?: boolean
} = {}) => {
  const apiClient = useApiClient()
  const session = useOptionalAuthSession()
  const scope = billingSessionScope(session?.me ?? null)
  return useQuery<UoaBillingCapability>({
    enabled: scope !== null && (!options.uoaSessionOnly || session?.me?.auth.providerType === 'uoa'),
    queryKey: billingCapabilityKey(scope),
    queryFn: () => apiClient.get('/api/billing/capability'),
    refetchOnWindowFocus: options.pollForAttention === true,
    refetchInterval: options.pollForAttention
      ? (query) => query.state.status === 'error' ? 60_000 : false
      : false,
    refetchIntervalInBackground: false,
    retry: false,
    // About fifteen surfaces observe this one projection; with no stale window
    // every late mounter refetched it. A team switch or token rotation is a new
    // key, so the window never carries one scope's answer into another.
    staleTime: BILLING_CAPABILITY_STALE_MS,
  })
}

export const useUoaBillingCredits =(options: { pollForAttention?: boolean } = {}) => {
  const apiClient = useApiClient()
  const session = useOptionalAuthSession()
  const pollForAttention = options.pollForAttention === true
  const foregroundUoaSession = pollForAttention && session?.me?.auth.providerType === 'uoa'
  const capability = useUoaBillingCapability({
    uoaSessionOnly: pollForAttention,
    pollForAttention,
  })
  const locale = useBillingLocale()
  return useQuery<BillingCreditsV1>({
    enabled: capability.data !== undefined && (!pollForAttention || foregroundUoaSession),
    queryKey: billingCreditsKey(capability.data?.scope ?? {
      organisationId: 'pending', teamId: 'pending', tokenVersion: -1, userId: 'pending',
    }, locale),
    queryFn: () => apiClient.get(billingApiUrl('/api/billing/credits', locale)),
    refetchOnWindowFocus: pollForAttention,
    refetchInterval: foregroundUoaSession ? 60_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
    staleTime: 0,
  })
}

export const useUoaBillingRecurringAddons = () => {
  const apiClient = useApiClient()
  const capability = useUoaBillingCapability()
  const locale = useBillingLocale()
  return useQuery<BillingRecurringAddonsV1>({
    enabled: capability.data !== undefined,
    queryKey: billingRecurringAddonsKey(capability.data?.scope ?? {
      organisationId: 'pending', teamId: 'pending', tokenVersion: -1, userId: 'pending',
    }, locale),
    queryFn: () => apiClient.get(billingApiUrl('/api/billing/recurring-addons', locale)),
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 0,
  })
}

const invalidateFunding = (
  queryClient: ReturnType<typeof useQueryClient>,
): void => {
  void queryClient.invalidateQueries({ queryKey: billingKeys.credits })
  void queryClient.invalidateQueries({ queryKey: billingKeys.recurringAddons })
  void queryClient.invalidateQueries({ queryKey: billingKeys.statement })
  void queryClient.invalidateQueries({ queryKey: billingKeys.capability })
}

/** All hosted funding actions share one native/browser handoff and mutation error path. */
const useHostedBillingMutation = <TVariables,>(
  path: (value: TVariables) => string,
  body?: (value: TVariables) => Record<string, unknown> | undefined,
  checkoutWindow?: RefObject<Window | null>,
) => {
  const apiClient = useApiClient()
  const context = useTeamContentContext()
  const locale = useBillingLocale()
  return useMutation<BillingHostedRedirectResponse, unknown, TVariables>({
    // Every hosted billing action renders its own refusal beside it (billingActionErrorMessage), in UOA's words;
    // the app-wide toast would say a second, vaguer thing over it.
    onError: () => undefined,
    mutationFn: async (value) => openBillingHostedRedirect(
      await apiClient.post<BillingHostedRedirectResponse>(billingApiUrl(path(value), locale), body?.(value)),
      context, checkoutWindow?.current,
    ),
  })
}

export const useUoaBillingCreditTopUp = (checkoutWindow?: RefObject<Window | null>) => useHostedBillingMutation<string>(
  (offerId) => `/api/billing/credits/top-ups/${offerId}`, undefined, checkoutWindow,
)

export const useUoaBillingAutoTopUpSetup = () => useHostedBillingMutation<string>(
  (optionId) => `/api/billing/credits/auto-top-up/options/${optionId}/setup`,
)

export const useUoaBillingAutoTopUpSelect = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  return useMutation<void, unknown, string>({
    // The automatic top-up dialog renders its own refusal.
    onError: () => undefined,
    mutationFn: (optionId) => apiClient.post(
      billingApiUrl(`/api/billing/credits/auto-top-up/options/${optionId}/select`, locale),
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}

export const useUoaBillingAutoTopUpDisable = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  return useMutation<void>({
    // The automatic top-up dialog renders its own refusal.
    onError: () => undefined,
    mutationFn: () => apiClient.post(billingApiUrl('/api/billing/credits/auto-top-up/disable', locale)),
    onSuccess: () => invalidateFunding(queryClient),
  })
}

export const useUoaBillingAutoTopUpRecover = () => useHostedBillingMutation<void>(
  () => '/api/billing/credits/auto-top-up/recover',
)

/** UOA chooses and verifies billing recipients; the browser supplies no target. */
export const useUoaBillingFundingRequest = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  return useMutation<UoaBillingFundingRequestResult>({
    mutationFn: () => apiClient.post(
      billingApiUrl('/api/billing/credits/funding-request', locale), {},
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}

export const useUoaBillingRecurringAddonCheckout = () => useHostedBillingMutation<string>(
  (offerId) => `/api/billing/recurring-addons/offers/${offerId}/subscribe`,
)

export const useUoaBillingRecurringAddonCancellationPreview = () => {
  const apiClient = useApiClient()
  const locale = useBillingLocale()
  return useMutation<BillingRecurringAddonCancellationPreviewV1, unknown, string>({
    mutationFn: (subscriptionId) => apiClient.post(
      billingApiUrl(`/api/billing/recurring-addons/subscriptions/${subscriptionId}/cancellation/preview`, locale),
    ),
  })
}

export const useUoaBillingRecurringAddonCancellationConfirm = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  return useMutation<
    BillingRecurringAddonCancellationConfirmationV1,
    unknown,
    { choice: 'cancel_addon'; idempotency_key: string; preview_token: string }
  >({
    mutationFn: (request) => apiClient.post(
      billingApiUrl('/api/billing/recurring-addons/cancellation/confirm', locale), request,
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}

export const useUoaBillingStatement = () => {
  const apiClient = useApiClient()
  const capability = useUoaBillingCapability()
  const locale = useBillingLocale()
  return useQuery<BillingStatementV2>({
    enabled: capability.data?.canReadStatement === true,
    queryKey: billingStatementKey(capability.data?.scope ?? {
      organisationId: 'pending', teamId: 'pending', tokenVersion: -1, userId: 'pending',
    }, locale),
    queryFn: () => apiClient.get(billingApiUrl('/api/billing/statement', locale)),
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 0,
  })
}

export const useUoaBillingHostedAction = () => useHostedBillingMutation<
  'portal' | 'upgrade' | { id: 'upgrade'; fixedSeatQuantity: number }
>(
  (action) => `/api/billing/actions/${typeof action === 'string' ? action : action.id}`,
  (action) => typeof action === 'string' ? undefined : { fixed_seat_quantity: action.fixedSeatQuantity },
)

export const useUoaBillingCancellationPreview = () => {
  const apiClient = useApiClient()
  const locale = useBillingLocale()
  return useMutation<BillingCancellationPreviewV1>({
    mutationFn: () => apiClient.post(billingApiUrl('/api/billing/cancellation/preview', locale)),
  })
}

export const useUoaBillingCancellationConfirm = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  return useMutation<
    BillingCancellationConfirmationV1,
    unknown,
    BillingCancellationConfirmRequest
  >({
    mutationFn: (request) => apiClient.post(
      billingApiUrl('/api/billing/cancellation/confirm', locale), request,
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}
