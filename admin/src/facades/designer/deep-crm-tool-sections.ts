import type { DeepCrmAgentToolsResponse } from '@nessie/schemas'
import i18n from '../../i18n/i18n'
import type { DesignerToolGroup, DesignerToolOption } from './tool-catalog'

/** The product's name: a section title, never translated. */
const DEEP_CRM_NAME = 'DeepCRM'

/**
 * The DeepCRM tools an agent may hold, as picker sections: one per team whose
 * CRM is DeepCRM, each holding DeepCRM's own groups in DeepCRM's order, and the
 * tools of each group in the order DeepCRM lists them. Nothing here names a
 * group or a tool — both come from DeepCRM's `_meta` on the wire
 * (docs/standards/tool-categories.md: a tool declares where it belongs).
 *
 * A row's default is the server's verdict for this agent, so the page and the
 * worker never disagree — a stale explicit grant reads off although the
 * agent's policy still names it. An explicit row is locked for a viewer who is
 * not an organisation owner: members switch standard rows only.
 */
export const deepCrmToolSections = (
  response: DeepCrmAgentToolsResponse | undefined,
  unavailableName = i18n.t('settings:team.teamNameUnavailable'),
): { groups: DesignerToolGroup[]; options: DesignerToolOption[] } => {
  if (!response || response.teams.length === 0) return { groups: [], options: [] }
  const options: DesignerToolOption[] = []
  const groups = response.teams.map((team): DesignerToolGroup => {
    const title = response.teams.length === 1 ? DEEP_CRM_NAME
      : `${DEEP_CRM_NAME} · ${team.teamName ?? unavailableName}`
    const sectionId = `deep-crm-${team.teamId}`
    const subgroups = [...team.groups]
      .sort((a, b) => a.order - b.order)
      .map((group): DesignerToolGroup => ({
        id: `${sectionId}-${group.id}`,
        name: group.label,
        switchable: true,
        tools: group.tools.map((tool) => ({
          allowMode: tool.access === 'explicit',
          code: tool.exposedName,
          deepCrm: {
            access: tool.access,
            enabled: tool.enabled,
            instanceId: team.instanceId,
            stale: tool.stale,
            teamId: team.teamId,
          },
          defaultEnabled: tool.enabled,
          description: tool.description,
          group: title,
          key: tool.registryEntryId,
          kind: 'mcp' as const,
          label: tool.name,
          locked: tool.access === 'explicit' && !response.viewerCanGrant,
          registryEntryId: tool.registryEntryId,
        })),
      }))
    const tools = subgroups.flatMap((group) => group.tools)
    options.push(...tools)
    return {
      descriptionKey: 'deepCrm.sectionDescription',
      id: sectionId,
      name: title,
      subgroups,
      tools,
    }
  })
  return { groups, options }
}

/**
 * The state a picker draws DeepCRM rows in: this session's edits over the
 * server's verdicts. The agent's policy is never read for these rows — a stale
 * grant is still `true` there, and it is off.
 */
export const deepCrmToolState = (
  options: readonly DesignerToolOption[],
  edits: Record<string, boolean> = {},
): Record<string, boolean> =>
  Object.fromEntries(options.map((option) => [option.key, edits[option.key] ?? option.defaultEnabled]))

