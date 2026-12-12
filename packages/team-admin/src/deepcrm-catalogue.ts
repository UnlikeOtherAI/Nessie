import type { AgentToolCatalogEntry } from './agent-tool-catalog.js'

/**
 * DeepCRM's rows in the Designer's two catalogues — the Personal Assistant's
 * `agent_tool_catalog` output and the Agent Designer's generated catalogue
 * block — read by team and DeepCRM group with their access classes, never
 * one by one among the connectors (seventy-five of them), so the Designer
 * can propose "Records and Activities on; Compliance off" and say why a merge
 * needs an owner's grant
 * (docs/plans/2026-09-28-deepcrm-agent-tools/grants-and-picker.md → "The
 * Designer's verbs"). One wording, so both faces say the same thing.
 */

const OTHER_GROUP = { id: 'other', label: 'Other', order: 999 }

/** A team's managed DeepCRM row, which the catalogues read by group. */
export const isDeepCrmCatalogueEntry = (entry: AgentToolCatalogEntry): boolean => entry.deepCrm !== undefined

export const deepCrmCatalogueGroupLines = (entries: readonly AgentToolCatalogEntry[]): string[] => {
  type Group = { teamName: string | null; label: string; order: number; standard: number; explicit: number }
  const groups = new Map<string, Group>()
  for (const entry of entries) {
    if (!entry.deepCrm) continue
    const group = entry.deepCrm.group ?? OTHER_GROUP
    const key = `${entry.deepCrm.teamName}\u0000${group.id}`
    const counted = groups.get(key)
      ?? { teamName: entry.deepCrm.teamName, label: group.label, order: group.order, standard: 0, explicit: 0 }
    counted[entry.deepCrm.access] += 1
    groups.set(key, counted)
  }
  return [...groups.values()]
    .sort((left, right) => (left.teamName ?? '').localeCompare(right.teamName ?? '') || left.order - right.order)
    .map((group) => ({ ...group, teamName: group.teamName ?? 'a team',
      total: group.standard + group.explicit }))
    .map((group) => `- DeepCRM · ${group.teamName} · ${group.label} (${group.total} tool${group.total === 1 ? '' : 's'})`
      + (group.standard > 0 ? ` | ${group.standard} standard: on by default, set false by registry id to disable` : '')
      + (group.explicit > 0
        ? ` | ${group.explicit} explicit: off until an organisation owner grants them (agent_tool_access_set)`
        : ''))
}
