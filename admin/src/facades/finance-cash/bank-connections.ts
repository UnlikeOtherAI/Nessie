import {
  FinanceBankActionResultSchema, FinanceBankDirectorySchema, FinanceBankSettingsSchema,
  FinanceBankStartedSchema, type FinanceBankDirectoryQuery,
} from '@nessie/schemas/finance-bank-connections'
import { openExternalAuthorizationUrl } from '../../lib/open-external-url'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useScopedFinanceRead } from '../finance-shared/read'

const path = '/api/v1/finance/bank-connections'

export const useBankDirectory = (input: FinanceBankDirectoryQuery) => useScopedFinanceRead(
  ['cash', 'bank-directory', input], path + '/directory', FinanceBankDirectorySchema, {
    params: { country: input.country, search: input.search, page: input.page },
    scopeError: 'Bank team changed',
  },
)

export function useBankConnections() {
  const api = useApiClient()
  const query = useScopedFinanceRead(['cash', 'bank-connections'], path, FinanceBankSettingsSchema, {
    scopeError: 'Bank team changed',
  })

  async function execute(id: string, action: 'start' | 'finish' | 'refresh' | 'disconnect', bankId?: string) {
    return runInAdmittedTeamContent(readTeamContentContext(), async () => {
      const allowed = action === 'disconnect' ? query.data?.canDisconnect : query.data?.canLink
      if (!query.canUse() || !allowed) throw new Error('Bank settings expired')
      if (action === 'start') {
        const reply = FinanceBankStartedSchema.parse(await api.post(path, { id, provider: 'finapi', bankId }))
        if (reply.id !== id || !query.canUse()) throw new Error('Bank settings expired')
        const result = await openExternalAuthorizationUrl(reply.url)
        if (result === 'browser' && query.canUse()) window.location.assign(reply.url)
        return 'pending' as const
      }
      const response = FinanceBankActionResultSchema.parse(await api.post(`${path}/${id}/${action}`, {}))
      if (response.id !== id || !query.canUse()) throw new Error('Bank settings expired')
      return response.status
    })
  }
  return { query, execute }
}
