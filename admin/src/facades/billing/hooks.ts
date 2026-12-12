import { ApiClientError } from '@nessie/client-core'
import type {
  OrganisationAddonCancellationConfirmation,
  OrganisationAddonCancellationPreview,
  OrganisationAddons,
  OrganisationCancellationConfirmation,
  OrganisationCancellationPreview,
} from './organisation-types'
import type { RefObject } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type {
  BillingCancellationConfirmRequest,
  BillingCreditsV1,
  BillingCustomerLocale,
  BillingHostedRedirectResponse,
  BillingModeBoundAction,
  BillingOrganisationFinancialScopeV1,
  BillingStatementV2,
} from '@unlikeotherai/billing-statement-protocol'
import type {
  MeResponse,
  UoaBillingCapability,
  UoaBillingFundingRequestResult,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { isBillingContextError } from './action-errors'
import { openBillingHostedRedirect } from './hosted-navigation'
import { billingKeys } from './keys'
import { billingApiUrl, useBillingLocale } from './presentation'

type BillingSessionScope = {
  organizationId: string
  sessionId: string
  teamId: string
  userId: string
}

const PENDING_SCOPE: UoaBillingCapability['scope'] = {
  organisationId: 'pending',
  teamId: 'pending',
  tokenVersion: -1,
  userId: 'pending',
}

const FUNDING_KEYS = [
  billingKeys.credits,
  billingKeys.recurringAddons,
  billingKeys.statement,
  billingKeys.overview,
  billingKeys.capability,
] as const

const billingSessionScope = (me: MeResponse | null): BillingSessionScope | null =>
  me
    ? {
        organizationId: me.context.organizationId,
        sessionId: me.session.sessionId,
        teamId: me.context.teamId,
        userId: me.user.id,
      }
    : null

const scopedKey = (
  prefix: readonly string[],
  scope: UoaBillingCapability['scope'],
  locale: BillingCustomerLocale,
  extra: readonly (string | number)[] = [],
) => [...prefix, scope.userId, scope.organisationId, scope.teamId, scope.tokenVersion, locale, ...extra] as const

export const billingCapabilityKey = (scope: BillingSessionScope | null) => [
  ...billingKeys.capability,
  scope?.userId ?? 'anonymous',
  scope?.organizationId ?? 'no-organization',
  scope?.teamId ?? 'no-team',
  scope?.sessionId ?? 'no-session',
] as const

export const billingCreditsKey = (scope: UoaBillingCapability['scope'], locale: BillingCustomerLocale) =>
  scopedKey(billingKeys.credits, scope, locale)

export const billingRecurringAddonsKey = (
  scope: UoaBillingCapability['scope'],
  locale: BillingCustomerLocale,
  financialScope?: BillingOrganisationFinancialScopeV1,
) =>
  scopedKey(
    billingKeys.recurringAddons,
    scope,
    locale,
    financialScope ? [financialScope.mode, financialScope.epoch, financialScope.revision] : [],
  )

export const billingStatementKey = (scope: UoaBillingCapability['scope'], locale: BillingCustomerLocale) =>
  scopedKey(billingKeys.statement, scope, locale)

export const billingPurchaseStatusKey = (
  scope: UoaBillingCapability['scope'],
  locale: BillingCustomerLocale,
  purchaseId: string,
) => scopedKey(billingKeys.purchaseStatus, scope, locale, [purchaseId])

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
  const session = useOptionalAuthSession()
  const scope = billingSessionScope(session?.me ?? null)
  return useApiQuery<UoaBillingCapability>({
    enabled: scope !== null && (!options.uoaSessionOnly || session?.me?.auth.providerType === 'uoa'),
    path: '/api/v1/billing-platform/billing/capability',
    queryKey: billingCapabilityKey(scope),
    refetchInterval: options.pollForAttention ? 60_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: BILLING_CAPABILITY_STALE_MS,
  })
}

export const useUoaBillingCredits = (options: { pollForAttention?: boolean } = {}) => {
  const session = useOptionalAuthSession()
  const pollForAttention = options.pollForAttention === true
  const foregroundUoaSession = pollForAttention && session?.me?.auth.providerType === 'uoa'
  const capability = useUoaBillingCapability({ uoaSessionOnly: pollForAttention, pollForAttention })
  const locale = useBillingLocale()
  const canRead = capability.isSuccess && capability.data.canManageBilling
  const query = useApiQuery<BillingCreditsV1>({
    enabled: canRead && (!pollForAttention || foregroundUoaSession),
    path: billingApiUrl('/api/v1/billing-platform/billing/credits', locale),
    queryKey: billingCreditsKey(capability.data?.scope ?? PENDING_SCOPE, locale),
    refetchInterval: foregroundUoaSession ? 60_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: pollForAttention,
    retry: false,
    staleTime: 0,
  })
  // Disabled queries retain cached data; revoked authority must not expose it.
  return { ...query, data: canRead ? query.data : undefined }
}

export const useUoaBillingRecurringAddons = (financialScope: BillingOrganisationFinancialScopeV1) => {
  const queryClient = useQueryClient()
  const capability = useUoaBillingCapability()
  const locale = useBillingLocale()
  const canRead = capability.isSuccess && capability.data.canManageBilling
  const query = useApiQuery<OrganisationAddons>({
    enabled: canRead,
    queryKey: billingRecurringAddonsKey(capability.data?.scope ?? PENDING_SCOPE, locale, financialScope),
    queryFn: async (apiClient) => {
      const path = withQueryParams('/api/v1/billing-platform/billing/recurring-addons', {
        billing_epoch: financialScope.epoch,
        billing_mode: financialScope.mode,
        billing_organisation_id: financialScope.organisation_id,
        billing_revision: financialScope.revision,
      })
      try {
        const result = await apiClient.get<OrganisationAddons>(billingApiUrl(path, locale))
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
  return { ...query, data: canRead ? query.data : undefined }
}

const invalidateFunding = async (queryClient: QueryClient): Promise<void> => {
  await Promise.all(FUNDING_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
}

const onBillingRefusal = async (error: unknown, _variables: unknown, { queryClient }: { queryClient: QueryClient }) => {
  if (isBillingContextError(error) || (error instanceof ApiClientError && error.status === 403)) {
    await invalidateFunding(queryClient)
  }
}

const displayedContext = (action: BillingModeBoundAction) => ({ billing_context: action.billing_context })

/** All hosted funding actions share one native/browser handoff and mutation error path. */
const useHostedBillingMutation = <TVariables,>(
  path: (value: TVariables) => string,
  body?: (value: TVariables) => Record<string, unknown> | undefined,
  checkoutWindow?: RefObject<Window | null>,
) => {
  const context = useTeamContentContext()
  const locale = useBillingLocale()
  return useApiMutation<BillingHostedRedirectResponse, TVariables>({
    mutationFn: async (apiClient, value) =>
      openBillingHostedRedirect(
        await apiClient.post<BillingHostedRedirectResponse>(billingApiUrl(path(value), locale), body?.(value)),
        context,
        checkoutWindow?.current,
      ),
    onError: onBillingRefusal,
    retry: false,
  })
}

const useBillingPostMutation = <TData, TVariables = void>(options: {
  body: (value: TVariables) => unknown
  invalidateOnSuccess?: boolean
  path: (value: TVariables) => string
  suppressToast?: boolean
}) => {
  const locale = useBillingLocale()
  return useApiMutation<TData, TVariables>({
    waitForInvalidation: true,
    invalidate: options.invalidateOnSuccess ? FUNDING_KEYS : undefined,
    mutationFn: (apiClient, value) =>
      apiClient.post<TData>(billingApiUrl(options.path(value), locale), options.body(value)),
    onError: options.suppressToast ? onBillingRefusal : undefined,
    retry: options.suppressToast ? false : undefined,
  })
}

export const useUoaBillingCreditTopUp = (checkoutWindow?: RefObject<Window | null>) =>
  useHostedBillingMutation<BillingModeBoundAction & { offerId: string }>(
    ({ offerId }) => `/api/v1/billing-platform/billing/credits/top-ups/${offerId}`,
    displayedContext,
    checkoutWindow,
  )

export const useUoaBillingAutoTopUpSetup = () =>
  useHostedBillingMutation<BillingModeBoundAction & { optionId: string }>(
    ({ optionId }) => `/api/v1/billing-platform/billing/credits/auto-top-up/options/${optionId}/setup`,
    displayedContext,
  )

export const useUoaBillingAutoTopUpSelect = () =>
  useBillingPostMutation<void, BillingModeBoundAction & { optionId: string }>({
    body: displayedContext,
    invalidateOnSuccess: true,
    path: ({ optionId }) => `/api/v1/billing-platform/billing/credits/auto-top-up/options/${optionId}/select`,
    suppressToast: true,
  })

export const useUoaBillingAutoTopUpDisable = () =>
  useBillingPostMutation<void, BillingModeBoundAction>({
    body: displayedContext,
    invalidateOnSuccess: true,
    path: () => '/api/v1/billing-platform/billing/credits/auto-top-up/disable',
    suppressToast: true,
  })

export const useUoaBillingAutoTopUpRecover = () =>
  useHostedBillingMutation<BillingModeBoundAction>(() => '/api/v1/billing-platform/billing/credits/auto-top-up/recover', displayedContext)

/** UOA chooses and verifies billing recipients; the browser supplies no target. */
export const useUoaBillingFundingRequest = () =>
  useBillingPostMutation<UoaBillingFundingRequestResult>({
    body: () => ({}),
    invalidateOnSuccess: true,
    path: () => '/api/v1/billing-platform/billing/credits/funding-request',
  })

export const useUoaBillingRecurringAddonCheckout = () =>
  useHostedBillingMutation<BillingModeBoundAction & { offerId: string }>(
    ({ offerId }) => `/api/v1/billing-platform/billing/recurring-addons/offers/${offerId}/subscribe`,
    displayedContext,
  )

export const useUoaBillingRecurringAddonCancellationPreview = () =>
  useBillingPostMutation<OrganisationAddonCancellationPreview, BillingModeBoundAction & { subscriptionId: string }>({
    body: displayedContext,
    path: ({ subscriptionId }) =>
      `/api/v1/billing-platform/billing/recurring-addons/subscriptions/${subscriptionId}/cancellation/preview`,
    suppressToast: true,
  })

export const useUoaBillingRecurringAddonCancellationConfirm = () =>
  useBillingPostMutation<
    OrganisationAddonCancellationConfirmation,
    { choice: 'cancel_addon'; idempotency_key: string; preview_token: string }
  >({
    body: (request) => request,
    invalidateOnSuccess: true,
    path: () => '/api/v1/billing-platform/billing/recurring-addons/cancellation/confirm',
  })

export const useUoaBillingStatement = () => {
  const capability = useUoaBillingCapability()
  const locale = useBillingLocale()
  const canRead = capability.isSuccess && capability.data.canManageBilling
  const query = useApiQuery<BillingStatementV2>({
    enabled: canRead && capability.data.canReadStatement,
    path: billingApiUrl('/api/v1/billing-platform/billing/statement', locale),
    queryKey: billingStatementKey(capability.data?.scope ?? PENDING_SCOPE, locale),
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 0,
  })
  return { ...query, data: canRead ? query.data : undefined }
}

export const useUoaBillingHostedAction = () =>
  useHostedBillingMutation<BillingModeBoundAction & { id: 'portal' | 'upgrade'; fixedSeatQuantity?: number }>(
    (action) => `/api/v1/billing-platform/billing/actions/${action.id}`,
    (action) => ({ ...displayedContext(action), fixed_seat_quantity: action.fixedSeatQuantity }),
  )

export const useUoaBillingCancellationPreview = () =>
  useBillingPostMutation<OrganisationCancellationPreview, BillingModeBoundAction>({
    body: displayedContext,
    path: () => '/api/v1/billing-platform/billing/cancellation/preview',
    suppressToast: true,
  })

export const useUoaBillingCancellationConfirm = () =>
  useBillingPostMutation<OrganisationCancellationConfirmation, BillingCancellationConfirmRequest>({
    body: (request) => request,
    invalidateOnSuccess: true,
    path: () => '/api/v1/billing-platform/billing/cancellation/confirm',
  })
