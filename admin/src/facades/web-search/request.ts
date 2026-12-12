import type { ApiClient } from '@nessie/client-core'
import { WebSearchResponseSchema, type WebSearchRequest } from '@nessie/schemas'

export const fetchWebSearchPage = (client: ApiClient, request: WebSearchRequest) =>
  client.post('/api/v1/integrations/web-search?response=envelope', request, undefined, WebSearchResponseSchema)
