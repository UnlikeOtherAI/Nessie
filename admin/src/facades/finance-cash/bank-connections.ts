import { FinanceBankActionResultSchema, FinanceBankSettingsSchema, FinanceBankStartedSchema, type FinanceBankProviderId } from '@nessie/schemas/finance-bank-connections'
import { useApiClient } from '../../providers/ApiClientProvider'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { openExternalAuthorizationUrl } from '../../lib/open-external-url'

const path = '/api/finance/bank-connections'
export function useBankConnections() {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const query = useFinancePageRead(['cash', 'bank-connections'], async () => {
    const page = FinanceBankSettingsSchema.parse(await api.get(path))
    if (page.organizationId !== admission.organizationId || page.teamId !== admission.teamId) throw new Error('Bank team changed')
    return page
  }, true)

  async function execute(id: string, action: 'start' | 'finish' | 'refresh' | 'disconnect', provider?: FinanceBankProviderId) {
    const scope = readTeamContentContext()
    return runInAdmittedTeamContent(scope, async () => {
      const allowed = action === 'disconnect' ? query.data?.canDisconnect : query.data?.canLink
      if (!query.canUse() || !allowed) throw new Error('Bank settings expired')
      if (action === 'start') {
        const reply = FinanceBankStartedSchema.parse(await api.post(path, { id, provider }))
        if (reply.id !== id || !query.canUse()) throw new Error('Bank settings expired')
        const result = await openExternalAuthorizationUrl(reply.url)
        if (result === 'browser' && query.canUse()) window.location.assign(reply.url)
        return 'pending' as const
      }
      const response = FinanceBankActionResultSchema.parse(await api.post(path + '/' + id + '/' + action, {}))
      if (response.id !== id || !query.canUse()) throw new Error('Bank settings expired')
      return response.status
    })
  }
  return { query, execute }
}
