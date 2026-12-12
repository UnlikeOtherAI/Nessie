import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import { PolicyRuleResponseSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useIsSuperAdmin } from '../auth/hooks'
import { usePagedList } from '../pagination/usePagedList'
import { policyKeys } from './keys'
import { policyRuleBody, type CreateRuleInput } from './form'

export const PolicyDirectoryRuleSchema = PolicyRuleResponseSchema.extend({
  defaultRule: z.enum(['protected', 'restored']).nullable(),
})
export type PolicyRule = z.infer<typeof PolicyDirectoryRuleSchema>

export const usePolicyRules = () => usePagedList<PolicyRule>({
  preferenceKey: 'policy-rules', enabled: useIsSuperAdmin(),
  path: '/api/v1/workflows/policy/rules', queryKey: policyKeys.page, schema: PolicyDirectoryRuleSchema.array(),
})
export const useCreatePolicyRule = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const { me } = useAuthSession()
  const permitted = useIsSuperAdmin()
  return useMutation({
    mutationFn: (input: CreateRuleInput) => {
      if (!permitted || !me) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      return api.post('/api/v1/workflows/policy/rules', policyRuleBody(input, me.context))
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: policyKeys.all }) },
  })
}
export const useDeletePolicyRule = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const permitted = useIsSuperAdmin()
  return useMutation({
    mutationFn: (id: string) => {
      if (!permitted) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      return api.delete(`/api/v1/workflows/policy/rules/${id}`)
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: policyKeys.all }) },
  })
}
