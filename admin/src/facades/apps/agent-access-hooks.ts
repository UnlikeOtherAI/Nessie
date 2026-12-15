import type { AgentToolPolicyTarget } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { useApiMutation } from '../shared/api-hooks'
import {
  invalidateAgentToolPolicy,
  useAgentToolPolicyTargets,
  useMcpToolRegistry,
  useSetAgentToolPolicyEntry,
  type McpToolRegistryRecord,
} from '../tool-grants/hooks'
import { APPS_QUERY_KEY } from './hooks'

export type AppAgentAccessSource = {
  canManage: boolean
  isError: boolean
  isLoading: boolean
  refetch: () => void
  targets: AgentToolPolicyTarget[]
  /**
   * Null for a viewer who may not read the registry at all — distinct from an
   * empty list, which means the app projected nothing.
   */
  tools: McpToolRegistryRecord[] | null
}

export const useAppAgentAccessSource = (): AppAgentAccessSource => {
  const canManage = useIsOrganizationAdmin()
  const toolsQuery = useMcpToolRegistry({}, canManage)
  const targetsQuery = useAgentToolPolicyTargets(canManage)

  return {
    canManage,
    isError: canManage && (toolsQuery.isError || targetsQuery.isError),
    isLoading: canManage && (toolsQuery.isLoading || targetsQuery.isLoading),
    refetch: () => {
      void toolsQuery.refetch()
      void targetsQuery.refetch()
    },
    targets: targetsQuery.data ?? [],
    tools: canManage ? toolsQuery.data ?? null : null,
  }
}

export type SetAppAgentAccessInput = {
  agentId: string
  enabled: boolean
  /** Every callable capability this app projected, in the order they are written. */
  toolRegistryEntryIds: readonly string[]
}

export type SetAppAgentAccessResult = {
  landed: number
  total: number
}

export class AppAgentAccessWriteError extends Error {
  override readonly name = 'AppAgentAccessWriteError'

  constructor(readonly landed: number, readonly total: number, readonly reason: string) {
    super(reason)
  }
}

export const writeAppAgentAccess = async (
  input: SetAppAgentAccessInput,
  writeEntry: (toolRegistryEntryId: string) => Promise<void>,
): Promise<SetAppAgentAccessResult> => {
  let landed = 0
  for (const toolRegistryEntryId of input.toolRegistryEntryIds) {
    try {
      await writeEntry(toolRegistryEntryId)
    } catch (caught) {
      throw new AppAgentAccessWriteError(
        landed,
        input.toolRegistryEntryIds.length,
        caught instanceof Error ? caught.message : 'the change could not be saved.',
      )
    }
    landed += 1
  }
  return { landed, total: input.toolRegistryEntryIds.length }
}

/** One switch, one sequential write per capability under the agent's advisory lock. */
export const useSetAppAgentAccess = () => {
  const setPolicyEntry = useSetAgentToolPolicyEntry()

  return useApiMutation<SetAppAgentAccessResult, SetAppAgentAccessInput>({
    mutationFn: (_api, input) => writeAppAgentAccess(input, async (toolRegistryEntryId) => {
      await setPolicyEntry.mutateAsync({
        agentId: input.agentId,
        enabled: input.enabled,
        invalidate: false,
        toolRegistryEntryId,
      })
    }),
    onSettled: (_data, _error, input, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
      invalidateAgentToolPolicy(queryClient, input.agentId)
    },
  })
}
