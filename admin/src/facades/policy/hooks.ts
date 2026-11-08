import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import { PolicyRuleResponseSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { usePagedList } from '../pagination/usePagedList'
import { policyKeys } from './keys'

export const PolicyDirectoryRuleSchema = PolicyRuleResponseSchema.extend({
  defaultRule: z.enum(['protected', 'restored']).nullable(),
})
export type PolicyRule = z.infer<typeof PolicyDirectoryRuleSchema>
type CreateRuleInput = { resourceType: string; action: string; effect: string;
  bindings: Array<{ actorType: string; actorId: string }> }

export const usePolicyRules = () => usePagedList<PolicyRule>({
  preferenceKey: 'policy-rules', enabled: useIsOrganizationAdmin(),
  path: '/api/policy/rules', queryKey: policyKeys.page, schema: PolicyDirectoryRuleSchema.array(),
})
export const useCreatePolicyRule = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const { me } = useAuthSession()
  const permitted = useIsOrganizationAdmin()
  return useMutation({
    mutationFn: (input: CreateRuleInput) => {
      const teamFinanceRule = input.resourceType === 'finance_draft' || input.resourceType === 'finance_books'
      if (!permitted || !me || (teamFinanceRule && !me.context.teamId))
        throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      return api.post('/api/policy/rules', {
        scope: teamFinanceRule ? 'team' : 'organization',
        scopeId: teamFinanceRule ? me.context.teamId : me.context.organizationId, ...input, priority: 100,
      })
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: policyKeys.all }) },
  })
}
export const useDeletePolicyRule = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const permitted = useIsOrganizationAdmin()
  return useMutation({
    mutationFn: (id: string) => {
      if (!permitted) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      return api.delete(`/api/policy/rules/${id}`)
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: policyKeys.all }) },
  })
}
