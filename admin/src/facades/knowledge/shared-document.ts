import { useQuery } from '@tanstack/react-query'
import { createApiResponseSchema, DOCUMENT_PUBLIC_LINK_PATHS, SharedDocumentViewSchema } from '@nessie/schemas'
import { getBaseUrl } from '../../lib/api-client'
import { sharedDocumentKeys } from './keys'

const envelope = createApiResponseSchema(SharedDocumentViewSchema.strip())
export const sharedDocumentAddress = (path: string): string => `${getBaseUrl()}${path}`
export const sharedDocumentContentPath = (token: string): string =>
  DOCUMENT_PUBLIC_LINK_PATHS.content(encodeURIComponent(token))

export const readSharedDocumentResponse = async (path: string, signal?: AbortSignal): Promise<Response> => {
  const response = await fetch(sharedDocumentAddress(path), {
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal,
  })
  if (!response.ok) throw new Error('Shared document unavailable')
  return response
}

export const useSharedDocumentView = (token: string) => useQuery({
  queryKey: sharedDocumentKeys.view(token),
  gcTime: 0,
  retry: false,
  queryFn: async ({ signal }) => {
    const response = await readSharedDocumentResponse(DOCUMENT_PUBLIC_LINK_PATHS.api(encodeURIComponent(token)), signal)
    return envelope.parse(await response.json()).data
  },
})

export const useSharedDocumentContent = (token: string, viewer: 'markdown' | 'image' | 'pdf') => useQuery({
  queryKey: sharedDocumentKeys.content(token, viewer),
  gcTime: 0,
  retry: false,
  queryFn: async ({ signal }) => {
    const response = await readSharedDocumentResponse(sharedDocumentContentPath(token), signal)
    return viewer === 'markdown' ? response.text() : response.blob()
  },
})
