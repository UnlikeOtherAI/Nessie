import type { ApiClient } from '@nessie/client-core'
import { FinanceNativeRecoveryQuerySchema } from '@nessie/schemas/finance-native-operations'
import { parseNativeRecovery, type FinanceNativeActionGateway } from './contracts'

export type NativeActionReviewReaders = Pick<FinanceNativeActionGateway, 'load' | 'review'>
/** API14 registers only original-operation recovery at this revision.
 * Review/context reads are mandatory injected adapters until their authenticated routes exist.
 * No POST writer, default admission, guessed review URL or source-to-issue conversion is supplied. */
export const createFinanceNativeActionGateway = (api: Pick<ApiClient, 'get'>,
  readers: NativeActionReviewReaders): FinanceNativeActionGateway => ({
  load: readers.load,
  review: readers.review,
  recover: async query => {
    const original = FinanceNativeRecoveryQuerySchema.parse(query)
    const search = new URLSearchParams({ ledgerId: original.ledgerId, action: original.action })
    return parseNativeRecovery(await api.get('/api/finance/native/operations/'
      + encodeURIComponent(original.key) + '?' + search))
  },
})
