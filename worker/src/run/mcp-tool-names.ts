import { deepWaterManifestToolNames } from '@nessie/mcp-manage'

const EXPOSE_NAME_PREFIX = 'mcp_'

/**
 * The DeepWater tool names Nessie manages (Water plan amendments N9.3): the
 * manifest's projected tools, derived so a contract change can never leave a
 * stale list behind, and `research_start`, which stays managed while legacy
 * launcher runs may still dispatch it through a team that has not upgraded.
 * The retirement of the launcher handoff (phase E) removes it.
 */
export const MANAGED_DEEP_WATER_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...deepWaterManifestToolNames(),
  'research_start',
])

/**
 * The three Task follow-ups Nessie itself declares for DeepCRM
 * (`deepcrm-task-tools.ts`). Reserved beside DeepCRM's own names whenever a
 * run holds a DeepCRM tool.
 */
export const DEEP_CRM_TASK_TOOL_NAMES = ['crm_task_get', 'crm_task_result', 'crm_task_cancel'] as const

/**
 * The names a run's managed connectors claim before any other connector's
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md → "Names the model
 * calls"). DeepCRM's are not a constant: they are the original names of the
 * run's managed DeepCRM rows, so a private connector that also names
 * `crm_record_get` is the one suffixed `_2`, never the managed one.
 */
export const managedMcpToolNames = (input: {
  deepWater: boolean
  deepCrmNames: readonly string[]
}): ReadonlySet<string> => new Set([
  ...(input.deepWater ? MANAGED_DEEP_WATER_TOOL_NAMES : []),
  ...input.deepCrmNames,
  ...(input.deepCrmNames.length > 0 ? DEEP_CRM_TASK_TOOL_NAMES : []),
])

const sanitizeName = (raw: string): string => {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60)
  return cleaned.length > 0 ? cleaned : 'tool'
}

const exposedNameFor = (toolName: string): string =>
  `${EXPOSE_NAME_PREFIX}${sanitizeName(toolName)}`

export const createMcpToolNameAllocator = (
  managedNames: ReadonlySet<string>,
): ((originalToolName: string, managed: boolean) => string) => {
  const managedExposedNames = new Set(
    [...managedNames].map(exposedNameFor),
  )
  const usedNames = new Set<string>()
  return (originalToolName, managed) => {
    let exposedName = exposedNameFor(originalToolName)
    if (!managed && managedExposedNames.has(exposedName)) {
      usedNames.add(exposedName)
    }
    let suffix = 2
    while (usedNames.has(exposedName)) {
      exposedName = `${exposedNameFor(originalToolName)}_${suffix}`
      suffix += 1
    }
    usedNames.add(exposedName)
    return exposedName
  }
}
