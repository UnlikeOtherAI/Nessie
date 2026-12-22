import { useMemo } from 'react'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import {
  useAgentToolPolicyTargets,
  useMcpToolRegistry,
} from '../../../facades/tool-grants/hooks'

export function useToolDetail(toolId: string | undefined) {
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const toolsQuery = useMcpToolRegistry({}, isOrganizationAdmin)
  const policyTargetsQuery = useAgentToolPolicyTargets(isOrganizationAdmin)

  const allTools = useMemo(() => toolsQuery.data ?? [], [toolsQuery.data])
  const tool = allTools.find((candidate) => candidate.id === toolId)

  const deepWaterDependencyPolicyKeys = useMemo(
    () =>
      allTools
        .filter((candidate) =>
          candidate.managedProductSlug === 'deep-water' && candidate.mcpInstanceId !== null)
        .map((candidate) => candidate.policyKey),
    [allTools],
  )

  return { isOrganizationAdmin, toolsQuery, policyTargetsQuery, tool, deepWaterDependencyPolicyKeys }
}
