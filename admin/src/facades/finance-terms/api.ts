import type { ApiClient } from '@nessie/client-core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AcceptFinanceTermsRequestSchema,
  AcceptFinanceTermsResponseSchema,
  FinanceTermsStatusSchema,
  type AcceptFinanceTermsRequest,
  type AcceptFinanceTermsResponse,
  type FinanceTermsClientMetadata,
  type FinanceTermsStatus,
} from '@nessie/schemas/finance-terms'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'

export type {
  AcceptFinanceTermsRequest,
  AcceptFinanceTermsResponse,
  FinanceTermsAcknowledgementsInput,
  FinanceTermsClientMetadata,
  FinanceTermsStatus,
  FinanceTermsSurface,
} from '@nessie/schemas/finance-terms'

const TERMS_BASE = '/api/v1/finance/terms'

export const financeTermsStatusKey = (userId: string | undefined, organizationId: string | undefined) =>
  ['finance', 'terms', 'status', userId ?? 'anonymous', organizationId ?? 'none'] as const

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')

const computeSha256Hex = async (payload: string): Promise<string | undefined> => {
  try {
    const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined
    if (!subtle) return undefined
    const encoded = new TextEncoder().encode(payload)
    const digest = await subtle.digest('SHA-256', encoded)
    return toHex(digest)
  } catch {
    return undefined
  }
}

export type CollectedBrowserEvidence = {
  clientTimezone: string
  pageUrl: string | null
  clientMetadata: FinanceTermsClientMetadata
}

export async function collectBrowserSignatureMetadata(): Promise<CollectedBrowserEvidence> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  const scr = typeof window !== 'undefined' ? window.screen : undefined
  const win = typeof window !== 'undefined' ? window : undefined

  let clientTimezone = 'UTC'
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (resolved && resolved.trim()) clientTimezone = resolved.trim().slice(0, 64)
  } catch {
    clientTimezone = 'UTC'
  }

  const pageUrl = win?.location?.href ? win.location.href.slice(0, 512) : null
  const languages = nav?.languages
    ? Array.from(nav.languages)
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, 16)
      .map((item) => item.trim().slice(0, 64))
    : undefined

  const baseMetadata: FinanceTermsClientMetadata = {
    ...(nav?.language ? { browserLanguage: nav.language.trim().slice(0, 64) } : {}),
    ...(languages && languages.length > 0 ? { languages } : {}),
    ...(nav?.platform ? { platform: nav.platform.trim().slice(0, 128) } : {}),
    ...(typeof scr?.width === 'number' && Number.isFinite(scr.width)
      ? { screenWidth: Math.max(0, Math.round(scr.width)) } : {}),
    ...(typeof scr?.height === 'number' && Number.isFinite(scr.height)
      ? { screenHeight: Math.max(0, Math.round(scr.height)) } : {}),
    ...(typeof win?.innerWidth === 'number' && Number.isFinite(win.innerWidth)
      ? { viewportWidth: Math.max(0, Math.round(win.innerWidth)) } : {}),
    ...(typeof win?.innerHeight === 'number' && Number.isFinite(win.innerHeight)
      ? { viewportHeight: Math.max(0, Math.round(win.innerHeight)) } : {}),
    ...(typeof scr?.colorDepth === 'number' && Number.isFinite(scr.colorDepth)
      ? { colorDepth: Math.max(0, Math.round(scr.colorDepth)) } : {}),
    ...(typeof win?.devicePixelRatio === 'number' && Number.isFinite(win.devicePixelRatio)
      ? { devicePixelRatio: Math.min(16, Math.max(0, Number(win.devicePixelRatio.toFixed(2)))) } : {}),
    ...(typeof nav?.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
      ? { hardwareConcurrency: Math.max(0, Math.round(nav.hardwareConcurrency)) } : {}),
    ...(typeof nav?.maxTouchPoints === 'number' && Number.isFinite(nav.maxTouchPoints)
      ? { maxTouchPoints: Math.max(0, Math.round(nav.maxTouchPoints)) } : {}),
    ...(typeof nav?.cookieEnabled === 'boolean' ? { cookiesEnabled: nav.cookieEnabled } : {}),
  }

  const previewHash = await computeSha256Hex(JSON.stringify({
    ...baseMetadata,
    clientTimezone,
    userAgent: nav?.userAgent ?? '',
  }))

  return {
    clientTimezone,
    pageUrl,
    clientMetadata: previewHash
      ? { ...baseMetadata, clientSignaturePreviewSha256: previewHash }
      : baseMetadata,
  }
}

export function useFinanceTermsStatus(enabled = true) {
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const userId = session?.me?.user.id
  const organizationId = session?.me?.context.organizationId
  const queryKey = financeTermsStatusKey(userId, organizationId)

  return useQuery<FinanceTermsStatus>({
    queryKey,
    enabled: Boolean(enabled && userId && organizationId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => FinanceTermsStatusSchema.parse(await api.get(`${TERMS_BASE}/status`)),
  })
}

export async function acceptFinanceTerms(
  api: ApiClient,
  payload: AcceptFinanceTermsRequest,
): Promise<AcceptFinanceTermsResponse> {
  const parsed = AcceptFinanceTermsRequestSchema.parse(payload)
  return AcceptFinanceTermsResponseSchema.parse(await api.post(`${TERMS_BASE}/accept`, parsed))
}

export function useMarkFinanceTermsAccepted() {
  const queryClient = useQueryClient()
  const session = useOptionalAuthSession()
  const userId = session?.me?.user.id
  const organizationId = session?.me?.context.organizationId

  return (accepted: AcceptFinanceTermsResponse) => {
    const queryKey = financeTermsStatusKey(userId, organizationId)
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
    void queryClient.invalidateQueries({ queryKey })
  }
}
