import { ApiClientError } from '@nessie/client-core'
import type { OrganisationCancellationPreview, OrganisationCancellationConfirmation, OrganisationAddons,
  OrganisationAddonCancellationPreview, OrganisationAddonCancellationConfirmation } from './organisation-types'
import type { RefObject } from 'react'
import { useQuery,
  useQueryClient, } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { BillingCancellationConfirmRequest, BillingCreditsV1, BillingCustomerLocale, BillingHostedRedirectResponse, BillingModeBoundAction, BillingStatementV2, BillingOrganisationFinancialScopeV1 } from '@unlikeotherai/billing-statement-protocol'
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
import { isBillingContextError } from './action-errors'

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
  financialScope?: BillingOrganisationFinancialScopeV1,
) => [
  ...billingKeys.recurringAddons,
  scope.userId,
  scope.organisationId,
  scope.teamId,
  scope.tokenVersion,
  locale,
  ...(financialScope ? [financialScope.mode, financialScope.epoch, financialScope.revision] : []),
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
    queryFn: () => apiClient.get('/api/v1/billing-platform/billing/capability'),
    refetchOnWindowFocus: true,
    refetchInterval: options.pollForAttention ? 60_000 : false,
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
  const canRead = capability.isSuccess && capability.data.canManageBilling
  const query = useQuery<BillingCreditsV1>({
    enabled: canRead && (!pollForAttention || foregroundUoaSession),
    queryKey: billingCreditsKey(capability.data?.scope ?? {
      organisationId: 'pending', teamId: 'pending', tokenVersion: -1, userId: 'pending',
    }, locale),
    queryFn: () => apiClient.get(billingApiUrl('/api/v1/billing-platform/billing/credits', locale)),
    refetchOnWindowFocus: pollForAttention,
    refetchInterval: foregroundUoaSession ? 60_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
    staleTime: 0,
  })
  // Disabled queries retain cached data; revoked authority must not expose it.
  return { ...query, data: canRead ? query.data : undefined }
}

export const useUoaBillingRecurringAddons = (financialScope: BillingOrganisationFinancialScopeV1) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const capability = useUoaBillingCapability()
  const locale = useBillingLocale()
  const canRead = capability.isSuccess && capability.data.canManageBilling
  const query = useQuery<OrganisationAddons>({
    enabled: canRead,
    queryKey: billingRecurringAddonsKey(capability.data?.scope ?? {
      organisationId: 'pending', teamId: 'pending', tokenVersion: -1, userId: 'pending',
    }, locale, financialScope),
    queryFn: async () => {
      const params = new URLSearchParams({ billing_organisation_id: financialScope.organisation_id,
        billing_mode: financialScope.mode, billing_epoch: financialScope.epoch,
        billing_revision: String(financialScope.revision) })
      try {
        const result = await apiClient.get<OrganisationAddons>(billingApiUrl(`/api/v1/billing-platform/billing/recurring-addons?${params}`, locale))
        const expectedMode = financialScope.mode === 'live' ? 'live' : 'test'
        if (result.collection.stripe_mode !== null && result.collection.stripe_mode !== expectedMode) {
          throw new ApiClientError('Review the updated billing options.', 'BILLING_CONTEXT_STALE', 409)
        }
        return result
      } catch (error) {
        if (isBillingContextError(error)) await queryClient.invalidateQueries({ queryKey: billingKeys.overview })
        if (error instanceof ApiClientError && error.status === 403) {
          await queryClient.invalidateQueries({ queryKey: billingKeys.capability })
        }
        throw error
      }
    },
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 0,
  })
  // Disabled queries retain cached data; revoked authority must not expose it.
  return { ...query, data: canRead ? query.data : undefined }
}

const invalidateFunding = async (
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<void> => {
  await Promise.all([billingKeys.credits, billingKeys.recurringAddons, billingKeys.statement,
    billingKeys.overview, billingKeys.capability].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
}

const useBillingActionRefusal = () => {
  const queryClient = useQueryClient()
  return async (error: unknown) => {
    if (isBillingContextError(error) || (error instanceof ApiClientError && error.status === 403)) {
      await invalidateFunding(queryClient)
    }
  }
}

const displayedContext = (action: BillingModeBoundAction) => ({ billing_context: action.billing_context })

/** All hosted funding actions share one native/browser handoff and mutation error path. */
const useHostedBillingMutation = <TVariables,>(
  path: (value: TVariables) => string,
  body?: (value: TVariables) => Record<string, unknown> | undefined,
  checkoutWindow?: RefObject<Window | null>,
) => {
  const apiClient = useApiClient()
  const context = useTeamContentContext()
  const locale = useBillingLocale()
  const onError = useBillingActionRefusal()
  return useMutation<BillingHostedRedirectResponse, unknown, TVariables>({
    // Every hosted billing action renders its own refusal beside it (billingActionErrorMessage), in UOA's words;
    // the app-wide toast would say a second, vaguer thing over it.
    onError,
    retry: false,
    mutationFn: async (value) => openBillingHostedRedirect(
      await apiClient.post<BillingHostedRedirectResponse>(billingApiUrl(path(value), locale), body?.(value)),
      context, checkoutWindow?.current,
    ),
  })
}

export const useUoaBillingCreditTopUp = (checkoutWindow?: RefObject<Window | null>) => useHostedBillingMutation<
  BillingModeBoundAction & { offerId: string }
>(
  ({ offerId }) => `/api/v1/billing-platform/billing/credits/top-ups/${offerId}`, displayedContext, checkoutWindow,
)

export const useUoaBillingAutoTopUpSetup = () => useHostedBillingMutation<
  BillingModeBoundAction & { optionId: string }
>(
  ({ optionId }) => `/api/v1/billing-platform/billing/credits/auto-top-up/options/${optionId}/setup`, displayedContext,
)

export const useUoaBillingAutoTopUpSelect = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  const onError = useBillingActionRefusal()
  return useMutation<void, unknown, BillingModeBoundAction & { optionId: string }>({
    // The automatic top-up dialog renders its own refusal.
    onError,
    retry: false,
    mutationFn: (action) => apiClient.post(
      billingApiUrl(`/api/v1/billing-platform/billing/credits/auto-top-up/options/${action.optionId}/select`, locale), displayedContext(action),
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}

export const useUoaBillingAutoTopUpDisable = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  const onError = useBillingActionRefusal()
  return useMutation<void, unknown, BillingModeBoundAction>({
    // The automatic top-up dialog renders its own refusal.
    onError,
    retry: false,
    mutationFn: (action) => apiClient.post(
      billingApiUrl('/api/v1/billing-platform/billing/credits/auto-top-up/disable', locale), displayedContext(action),
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}

export const useUoaBillingAutoTopUpRecover = () => useHostedBillingMutation<BillingModeBoundAction>(
  () => '/api/v1/billing-platform/billing/credits/auto-top-up/recover', displayedContext,
)

/** UOA chooses and verifies billing recipients; the browser supplies no target. */
export const useUoaBillingFundingRequest = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  return useMutation<UoaBillingFundingRequestResult>({
    mutationFn: () => apiClient.post(
      billingApiUrl('/api/v1/billing-platform/billing/credits/funding-request', locale), {},
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}

export const useUoaBillingRecurringAddonCheckout = () => useHostedBillingMutation<
  BillingModeBoundAction & { offerId: string }
>(
  ({ offerId }) => `/api/v1/billing-platform/billing/recurring-addons/offers/${offerId}/subscribe`, displayedContext,
)

export const useUoaBillingRecurringAddonCancellationPreview = () => {
  const apiClient = useApiClient()
  const locale = useBillingLocale()
  const onError = useBillingActionRefusal()
  return useMutation<
    OrganisationAddonCancellationPreview, unknown, BillingModeBoundAction & { subscriptionId: string }
  >({
    onError,
    retry: false,
    mutationFn: (action) => apiClient.post(
      billingApiUrl(`/api/v1/billing-platform/billing/recurring-addons/subscriptions/${action.subscriptionId}/cancellation/preview`, locale),
      displayedContext(action),
    ),
  })
}

export const useUoaBillingRecurringAddonCancellationConfirm = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  return useMutation<
    OrganisationAddonCancellationConfirmation,
    unknown,
    { choice: 'cancel_addon'; idempotency_key: string; preview_token: string }
  >({
    mutationFn: (request) => apiClient.post(
      billingApiUrl('/api/v1/billing-platform/billing/recurring-addons/cancellation/confirm', locale), request,
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}

export const useUoaBillingStatement = () => {
  const apiClient = useApiClient()
  const capability = useUoaBillingCapability()
  const locale = useBillingLocale()
  const canRead = capability.isSuccess && capability.data.canManageBilling
  const query = useQuery<BillingStatementV2>({
    enabled: canRead && capability.data.canReadStatement,
    queryKey: billingStatementKey(capability.data?.scope ?? {
      organisationId: 'pending', teamId: 'pending', tokenVersion: -1, userId: 'pending',
    }, locale),
    queryFn: () => apiClient.get(billingApiUrl('/api/v1/billing-platform/billing/statement', locale)),
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 0,
  })
  // Disabled queries retain cached data; revoked authority must not expose it.
  return { ...query, data: canRead ? query.data : undefined }
}

export const useUoaBillingHostedAction = () => useHostedBillingMutation<
  BillingModeBoundAction & { id: 'portal' | 'upgrade'; fixedSeatQuantity?: number }
>(
  (action) => `/api/v1/billing-platform/billing/actions/${action.id}`,
  (action) => ({ ...displayedContext(action), fixed_seat_quantity: action.fixedSeatQuantity }),
)

export const useUoaBillingCancellationPreview = () => {
  const apiClient = useApiClient()
  const locale = useBillingLocale()
  const onError = useBillingActionRefusal()
  return useMutation<OrganisationCancellationPreview, unknown, BillingModeBoundAction>({
    onError,
    retry: false,
    mutationFn: (action) => apiClient.post(billingApiUrl('/api/v1/billing-platform/billing/cancellation/preview', locale), displayedContext(action)),
  })
}

export const useUoaBillingCancellationConfirm = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  return useMutation<
    OrganisationCancellationConfirmation,
    unknown,
    BillingCancellationConfirmRequest
  >({
    mutationFn: (request) => apiClient.post(
      billingApiUrl('/api/v1/billing-platform/billing/cancellation/confirm', locale), request,
    ),
    onSuccess: () => invalidateFunding(queryClient),
  })
}
