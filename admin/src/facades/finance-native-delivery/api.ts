import type { ApiClient } from '@nessie/client-core'
import { FINANCE_NATIVE_API_BASE } from '@nessie/schemas/finance-native-transport'
import { FinanceMailSelectionSchema, FinanceMailSendSchema, FinanceMailStatusSchema, type FinanceMailSend,
  type FinanceMailSelection } from '@nessie/schemas/finance-native-legal'
import { sameFinanceNativeId } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'

export function createFinanceMailGateway(api: Pick<ApiClient, 'get' | 'post'>, raw: FinanceMailSelection) {
  const selection = FinanceMailSelectionSchema.parse(raw)
  const path = FINANCE_NATIVE_API_BASE + '/preparations/' + encodeURIComponent(selection.documentId) + '/email'
  const baseQuery = { ledgerId: selection.ledgerId, documentKind: selection.documentKind }
  const recordPath = withQueryParams(path + '/record', baseQuery)
  const url = withQueryParams(path, { ...baseQuery, artifactId: selection.artifactId })
  const readResponse = (input: unknown) => {
    const result = FinanceMailStatusSchema.parse(input)
    if (!sameFinanceNativeId(result.ledgerId, selection.ledgerId)
      || !sameFinanceNativeId(result.documentId, selection.documentId)
      || !sameFinanceNativeId(result.artifactId, selection.artifactId)) throw new Error('Finance mail selection retired')
    return result
  }
  return {
    read: async () => readResponse(await api.get(url)),
    send: async (input: FinanceMailSend) => readResponse(await api.post(url, FinanceMailSendSchema.parse(input))),
    record: async () => readResponse(await api.post(recordPath, { artifactId: selection.artifactId })),
  }
}
