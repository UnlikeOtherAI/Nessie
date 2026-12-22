import type { AgentToolPolicyTarget } from '@nessie/schemas'
import type { McpToolRegistryRecord } from '../../../facades/tool-grants/hooks'

/**
 * The Personal Assistant holds every builtin it is eligible for whatever its
 * policy says (the worker's gate), so its row on such a tool is on and is not
 * a switch: turning it off would change nothing the assistant can do.
 */
export const heldByPersonalAssistant = (target: AgentToolPolicyTarget, tool: McpToolRegistryRecord): boolean =>
  target.agentKind === 'personal_assistant' && tool.heldByPersonalAssistant === true

export const isReviewable = (tool: McpToolRegistryRecord) =>
  !tool.builtin && tool.mcpInstanceId !== null && tool.managedProductSlug === null

export function explicitToolAccess(
  target: AgentToolPolicyTarget, tool: McpToolRegistryRecord, deepWaterDependencyPolicyKeys: string[],
) {
  const alwaysHeld = heldByPersonalAssistant(target, tool)
  const baseline = alwaysHeld || target.toolPolicy[tool.policyKey] === true
  const updaterManaged = !alwaysHeld
    && tool.toolId === 'deep_water_run_update'
    && baseline
    && (
      Object.entries(target.toolPolicy).some(
        ([key, enabled]) =>
          enabled && key.startsWith('__nessie_deep_water_bundle__:'),
      )
      || deepWaterDependencyPolicyKeys.some(
        (key) => target.toolPolicy[key] === true,
      )
    )

  return { alwaysHeld, baseline, updaterManaged }
}
