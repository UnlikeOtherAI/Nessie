import { deepCrmToolClassFromMetadata } from '@nessie/mcp-manage'

import { isManagedDeepCrmCatalog } from '../deepcrm-transport.js'
import { formatSection } from './tool-output.js'

/**
 * DeepCRM in the Designer's protected-access read
 * (docs/plans/2026-09-28-deepcrm-agent-tools/grants-and-picker.md → "The
 * Designer's verbs"): its rows under a heading per team and DeepCRM group,
 * in DeepCRM's group order, each with its access class — explicit rows
 * granted or not, standard rows on or off by the agent's policy — so "give it
 * the whole Records group" is one `agent_tool_access_set` with every id of
 * the group.
 */

export const isDeepCrmCatalogEntry = (instance: {
  catalogEntry: { name: string; visibility: string; integratedProducts: Array<{ slug: string }> }
} | null): boolean => Boolean(instance && isManagedDeepCrmCatalog(instance.catalogEntry))

export type DeepCrmAccessRow = {
  id: string
  label: string
  metadata: unknown
  teamName: string
}

export const describeDeepCrmAccess = (input: {
  rows: readonly DeepCrmAccessRow[]
  /** A current, fingerprinted grant for this agent (explicit rows). */
  granted: (registryEntryId: string) => boolean
  toolPolicy: Record<string, boolean> | null
}): string[] => {
  const sections = new Map<string, { teamName: string; order: number; title: string; lines: string[] }>()
  for (const row of [...input.rows].sort((left, right) => left.label.localeCompare(right.label))) {
    const toolClass = deepCrmToolClassFromMetadata(row.metadata)
    const group = toolClass.group ?? { id: 'other', label: 'Other', order: 999 }
    const key = `${row.teamName}\u0000${group.id}`
    const section = sections.get(key) ?? {
      teamName: row.teamName, order: group.order, title: `DeepCRM · ${row.teamName} · ${group.label}`, lines: [],
    }
    const state = toolClass.access === 'explicit'
      ? input.granted(row.id) ? 'granted' : 'not granted'
      : input.toolPolicy?.[row.id] === false ? 'off' : 'on'
    section.lines.push(`- ${row.label} | registryId=${row.id} | ${toolClass.access} | ${state}`)
    sections.set(key, section)
  }
  return [...sections.values()]
    .sort((left, right) => left.teamName.localeCompare(right.teamName) || left.order - right.order)
    .map((section) => formatSection(section.title, section.lines))
}
