import type { ApiClient } from '@nessie/client-core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AcceptFinanceTermsRequestSchema,
  AcceptFinanceTermsResponseSchema,
  FinanceTermsStatusSchema,
  resolveFinanceTermsLanguage,
  type AcceptFinanceTermsRequest,
  type AcceptFinanceTermsResponse,
  type FinanceTermsLanguage,
  type FinanceTermsStatus,
} from '@nessie/schemas/finance-terms'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'

export type {
  AcceptFinanceTermsRequest,
  AcceptFinanceTermsResponse,
  FinanceTermsAcknowledgementsInput,
  FinanceTermsClientMetadata,
  FinanceTermsLanguage,
  FinanceTermsStatus,
  FinanceTermsSurface,
} from '@nessie/schemas/finance-terms'

const TERMS_BASE = '/api/v1/finance/terms'

export const financeTermsStatusKey = (
  userId: string | undefined,
  organizationId: string | undefined,
  language: FinanceTermsLanguage = 'en',
) => ['finance', 'terms', 'status', userId ?? 'anonymous', organizationId ?? 'none', language] as const

export type CollectedAcceptanceContext = {
  clientTimezone: string
  pagePath: string | null
}

/**
 * Collect strictly minimal, non-fingerprinting context (timezone + pathname only).
 * Does NOT read hardware concurrency, screen/viewport dimensions, colour depth,
 * device pixel ratio, touch points, or cookie flags (UK PECR reg. 6 / CZ § 89(3)).
 */
export function collectAcceptanceContext(): CollectedAcceptanceContext {
  const win = typeof window !== 'undefined' ? window : undefined

  let clientTimezone = 'UTC'
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (resolved && resolved.trim()) clientTimezone = resolved.trim().slice(0, 64)
  } catch {
    clientTimezone = 'UTC'
  }

  const pagePath = win?.location?.pathname ? win.location.pathname.slice(0, 512) : null
  return { clientTimezone, pagePath }
}

export function useFinanceTermsStatus(enabled = true, uiLocale?: string) {
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const userId = session?.me?.user.id
  const organizationId = session?.me?.context.organizationId
  const language = resolveFinanceTermsLanguage(uiLocale)
  const queryKey = financeTermsStatusKey(userId, organizationId, language)

  return useQuery<FinanceTermsStatus>({
    queryKey,
    enabled: Boolean(enabled && userId && organizationId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => FinanceTermsStatusSchema.parse(
      await api.get(`${TERMS_BASE}/status?locale=${encodeURIComponent(language)}`),
    ),
  })
}

export async function acceptFinanceTerms(
  api: ApiClient,
  payload: AcceptFinanceTermsRequest,
): Promise<AcceptFinanceTermsResponse> {
  const parsed = AcceptFinanceTermsRequestSchema.parse(payload)
  return AcceptFinanceTermsResponseSchema.parse(await api.post(`${TERMS_BASE}/accept`, parsed))
}

export function useMarkFinanceTermsAccepted(uiLocale?: string) {
  const queryClient = useQueryClient()
  const session = useOptionalAuthSession()
  const userId = session?.me?.user.id
  const organizationId = session?.me?.context.organizationId
  const language = resolveFinanceTermsLanguage(uiLocale)

  return (accepted: AcceptFinanceTermsResponse) => {
    const queryKey = financeTermsStatusKey(userId, organizationId, language)
    queryClient.setQueryData<FinanceTermsStatus>(queryKey, (previous) => (
      previous
        ? {
          ...previous,
          accepted: true,
          acceptedVersion: accepted.acceptedVersion,
          acceptedAt: accepted.acceptedAt,
          acceptanceId: accepted.acceptanceId,
          acceptanceDigestSha256: accepted.acceptanceDigestSha256,
        }
        : undefined
    ))
    void queryClient.invalidateQueries({ queryKey: ['finance', 'terms', 'status'] })
  }
}
