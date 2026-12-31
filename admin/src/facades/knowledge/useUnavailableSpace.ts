import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { retireAgentDocumentHome } from '../agents/document-access'
import { knowledgeKeys } from './keys'

export const knowledgeAccessLost = (error: unknown) =>
  error instanceof ApiClientError && [403, 404, 410].includes(error.status ?? 0)

/** Only a refusal of the whole space retires its links. A page or shared
 * subfolder has its own grant, and a network error still offers Retry. */
export const useUnavailableSpace = (spaceId: string | undefined, pagesError: unknown, spaceError: unknown) => {
  const client = useQueryClient()
  const unavailable = Boolean(spaceId && (knowledgeAccessLost(pagesError) || knowledgeAccessLost(spaceError)))
  useEffect(() => {
    if (!spaceId || !unavailable) return
    // A fresher response may have superseded the refusal before the effect ran.
    const keys = [knowledgeKeys.space(spaceId), knowledgeKeys.pageSummaries(spaceId)]
    if (keys.some(key => knowledgeAccessLost(client.getQueryState(key)?.error))) {
      retireAgentDocumentHome(client, spaceId)
    }
  }, [client, spaceId, unavailable])
  return unavailable
}
