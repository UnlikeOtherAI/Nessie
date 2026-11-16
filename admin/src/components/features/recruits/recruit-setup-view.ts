import type { NessieRecruitSetup, NessieRecruitSetupItem, NessieRecruitSetupKind } from '@nessie/schemas'

/**
 * A hired recruit's setup list as rows (docs/standards/nessie-recruits.md →
 * "Setup"). Each row says whether its step is done and where the control that
 * does it lives; the words are the component's. Pure, so every row's state and
 * destination is testable without rendering.
 */

/** Where the Agent Store's "Provided by Nessie" shelf is; the doorways open it. */
export const NESSIE_RECRUITS_SHELF_PATH = '/admin/agent-store'

/** Research is granted on the research service's own Agents tab. */
const RESEARCH_AGENTS_PATH = '/admin/apps/deep-water?tab=agents'

export type RecruitSetupRow = {
  done: boolean
  href: string
  kind: NessieRecruitSetupKind
  /** The research service is not on in this team, so the row says that instead. */
  unavailable: boolean
}

const agentAccessPath = (agentId: string): string => `/admin/agents/${encodeURIComponent(agentId)}?tab=access`

const rowOf = (item: NessieRecruitSetupItem, agentId: string): RecruitSetupRow => {
  switch (item.kind) {
    case 'project_channel':
      return {
        done: item.done, kind: item.kind, unavailable: false,
        // In a room: open it. Not yet: a project's room is where people add it.
        href: item.channelId ? `/channels/${encodeURIComponent(item.channelId)}` : '/projects',
      }
    case 'clients_role':
      return {
        done: item.done, kind: item.kind, unavailable: false,
        href: item.endpointId ? `/comms/accounts/${encodeURIComponent(item.endpointId)}` : '/comms/accounts',
      }
    case 'research':
      return { done: item.done, href: RESEARCH_AGENTS_PATH, kind: item.kind, unavailable: !item.available }
    case 'client_records':
      return { done: item.done, href: agentAccessPath(agentId), kind: item.kind, unavailable: false }
    case 'skill_published':
      return {
        done: false, kind: item.kind, unavailable: false,
        href: item.skillId ? `/admin/advanced/skills/${encodeURIComponent(item.skillId)}` : '/admin/advanced/skills',
      }
  }
}

/** The rows to show: none for an agent that is not a hired recruit, none once every step is done. */
export const recruitSetupRows = (setup: NessieRecruitSetup | undefined, agentId: string): RecruitSetupRow[] => {
  if (!setup?.recruitKey) return []
  const rows = setup.items.map((item) => rowOf(item, agentId))
  return rows.every((row) => row.done) ? [] : rows
}
