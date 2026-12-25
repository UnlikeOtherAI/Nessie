import { useQuery } from '@tanstack/react-query'
import { createApiResponseSchema, DOCUMENT_PUBLIC_LINK_PATHS, SharedDocumentViewSchema } from '@nessie/schemas'
import { getBaseUrl } from '../../lib/api-client'
import { sharedDocumentKeys } from './keys'

const envelope = createApiResponseSchema(SharedDocumentViewSchema)
export const sharedDocumentAddress = (path: string): string => `${getBaseUrl()}${path}`
export const sharedDocumentContentPath = (token: string): string =>
  DOCUMENT_PUBLIC_LINK_PATHS.content(encodeURIComponent(token))

class SharedDocumentHttpError extends Error {
  constructor(readonly status: number) {
    super('Shared document request failed')
  }
}

export const sharedDocumentIsMissing = (error: unknown): boolean =>
  error instanceof SharedDocumentHttpError && error.status === 404

export const readSharedDocumentResponse = async (
  path: string, signal?: AbortSignal, range?: string,
): Promise<Response> => {
  const response = await fetch(sharedDocumentAddress(path), {
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal,
    headers: range ? { Range: range } : undefined,
  })
  if (!response.ok) throw new SharedDocumentHttpError(response.status)
  return response
}

export const requestDownloadCode = async (token: string) => {
  const response = await fetch(sharedDocumentAddress(DOCUMENT_PUBLIC_LINK_PATHS.code(token)), {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
  })
  if (!response.ok) throw new SharedDocumentHttpError(response.status)
}

export const downloadSharedFile = async (token: string, code: string) => {
  const response = await fetch(sharedDocumentAddress(DOCUMENT_PUBLIC_LINK_PATHS.download(token)), {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }),
  })
  if (!response.ok) throw new SharedDocumentHttpError(response.status)
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get('content-disposition') ?? '')?.[1]
  return { blob: await response.blob(), filename: encoded ? decodeURIComponent(encoded) : null }
}

export const useSharedDocumentView = (token: string) => useQuery({
  queryKey: sharedDocumentKeys.view(token),
  gcTime: 0,
  retry: false,
  queryFn: async ({ signal }) => {
    const path = DOCUMENT_PUBLIC_LINK_PATHS.api(encodeURIComponent(token), window.location.host)
    const response = await readSharedDocumentResponse(path, signal)
    return envelope.parse(await response.json()).data
  },
})

export const useSharedDocumentContent = (token: string, viewer: 'markdown' | 'html' | 'image' | 'pdf' | null) => useQuery({
  queryKey: sharedDocumentKeys.content(token, viewer ?? 'none'),
  enabled: viewer !== null,
  gcTime: 0,
  retry: false,
  queryFn: async ({ signal }) => {
    const response = await readSharedDocumentResponse(sharedDocumentContentPath(token), signal)
    return viewer === 'markdown' || viewer === 'html' ? response.text() : response.blob()
  },
})
