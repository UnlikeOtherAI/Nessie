import { z } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import { PolicyRuleResponseSchema } from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useIsSuperAdmin } from '../auth/hooks'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation } from '../shared/api-hooks'
import { policyRuleBody, type CreateRuleInput } from './form'
import { policyKeys } from './keys'

export const PolicyDirectoryRuleSchema = PolicyRuleResponseSchema.extend({
  defaultRule: z.enum(['protected', 'restored']).nullable(),
})
export type PolicyRule = z.infer<typeof PolicyDirectoryRuleSchema>

export const usePolicyRules = () => {
  const { me } = useAuthSession()
  return usePagedList<PolicyRule>({
    enabled: useIsSuperAdmin(),
    path: '/api/v1/workflows/policy/rules',
    preferenceKey: 'policy-rules',
    queryKey: policyKeys.page(me?.user.id, me?.context.organizationId, me?.context.teamId),
    gcTime: 0,
    schema: PolicyDirectoryRuleSchema.array(),
  })
}

export const useCreatePolicyRule = () => {
  const { me } = useAuthSession()
  const permitted = useIsSuperAdmin()
  return useApiMutation<unknown, CreateRuleInput>({
    invalidate: [policyKeys.all],
    mutationFn: (api, input) => {
      if (!permitted || !me) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      return api.post('/api/v1/workflows/policy/rules', policyRuleBody(input, me.context))
    },
  })
}

export const useDeletePolicyRule = () => {
  const permitted = useIsSuperAdmin()
  return useApiMutation<unknown, string>({
    invalidate: [policyKeys.all],
    mutationFn: (api, id) => {
      if (!permitted) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      return api.delete(`/api/v1/workflows/policy/rules/${id}`)
    },
  })
}
