import type {
  NessieRecruitAccess,
  NessieRecruitSetup,
  NessieRecruitSetupItem,
  NessieRecruitSetupKind,
} from '@nessie/schemas'

/**
 * A hired recruit's setup list as rows (docs/standards/nessie-recruits.md →
 * "Setup"). Each row says whether its step is done, whether this reader can do
 * it, and — when they can — the exact control that does it; the words are the
 * component's. Pure, so every row's state and destination is testable without
 * rendering.
 */

/** Where the Agent Store's "Provided by Nessie" shelf is; the doorways open it. */
export const NESSIE_RECRUITS_SHELF_PATH = '/admin/agent-store'

/** The query parameter a channel's doorway carries, so the hire returns there. */
export const RECRUIT_FOR_CHANNEL_PARAM = 'forChannel'

/** The query parameter the hire returns to a channel with: the agent just hired. */
export const RECRUIT_HIRED_PARAM = 'hired'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

/** The id in a query parameter, only when it is shaped like one; the page then checks it is the team's. */
export const recruitParamId = (value: string | null): string | null => (value && UUID.test(value) ? value : null)

const channelPath = (endpointId: string): string => `/comms/accounts/${encodeURIComponent(endpointId)}`

/** The shelf, carrying the channel a doorway was pressed on. */
export const recruitShelfPath = (endpointId?: string): string => endpointId
  ? `${NESSIE_RECRUITS_SHELF_PATH}?${RECRUIT_FOR_CHANNEL_PARAM}=${encodeURIComponent(endpointId)}`
  : NESSIE_RECRUITS_SHELF_PATH

/** After a hire from a channel: back to that channel, with the new agent to offer in its picker. */
export const recruitHiredChannelPath = (endpointId: string, agentId: string): string =>
  `${channelPath(endpointId)}?${RECRUIT_HIRED_PARAM}=${encodeURIComponent(agentId)}`

/** Research is granted on the research service's Agents tab and turned on for the team on its Connect tab. */
const RESEARCH_AGENTS_PATH = '/admin/apps/deep-water?tab=agents'
const RESEARCH_CONNECT_PATH = '/admin/apps/deep-water?tab=connect'
/** The team's CRM choice: the one place client records are connected. */
const CRM_SETTINGS_PATH = '/comms/crm-settings'

export type RecruitSetupRow = {
  /** An access row's access: it is given or taken away on the row itself, so it has no link. */
  access: NessieRecruitAccess | null
  canAct: boolean
  done: boolean
  /** The control that does the step, or null when this reader cannot do it and the row names who can. */
  href: string | null
  /** Unique within the list: the kind, and an access row's access. */
  id: string
  kind: NessieRecruitSetupKind
  /** The agent's Clients role lapsed and needs renewing on its channel. */
  needsRenewal: boolean
  /** The research service is not on in this team, so the row says that instead. */
  unavailable: boolean
}

/** The client-record switch on the agent's Access tab: `#agent-tool-…` opens its group and scrolls to it. */
export const agentToolControlPath = (agentId: string, toolId: string): string =>
  `/admin/agents/${encodeURIComponent(agentId)}?tab=access#agent-tool-${encodeURIComponent(toolId)}`

const destination = (item: NessieRecruitSetupItem, agentId: string): string | null => {
  switch (item.kind) {
    case 'access':
      return null
    case 'project_channel':
      // In a room: open it. Not yet: a project's room is where people add it.
      return item.channelId ? `/channels/${encodeURIComponent(item.channelId)}` : '/projects'
    case 'clients_role':
      return item.endpointId ? channelPath(item.endpointId) : '/comms/accounts'
    case 'research':
      return item.available ? RESEARCH_AGENTS_PATH : RESEARCH_CONNECT_PATH
    case 'client_records_connected':
      return CRM_SETTINGS_PATH
    case 'client_records':
      return agentToolControlPath(agentId, 'clients_crm_read')
    case 'skill_published':
      return item.skillId ? `/admin/advanced/skills/${encodeURIComponent(item.skillId)}` : '/admin/advanced/skills'
  }
}

const rowOf = (item: NessieRecruitSetupItem, agentId: string): RecruitSetupRow => {
  // The skill row reaches only a platform superuser, who is the one to publish it.
  const canAct = item.kind === 'skill_published' ? true : item.canAct
  return {
    access: item.kind === 'access' ? item.access : null,
    canAct,
    done: item.done,
    href: canAct ? destination(item, agentId) : null,
    id: item.kind === 'access' ? `access:${item.access}` : item.kind,
    kind: item.kind,
    needsRenewal: item.kind === 'clients_role' && item.needsRenewal,
    unavailable: item.kind === 'research' && !item.available,
  }
}

export type RecruitSetupView =
  | { kind: 'none' }
  | { kind: 'ready'; channelId: string | null }
  | { kind: 'rows'; rows: RecruitSetupRow[] }

/** None for an agent that is not a hired recruit; one ready line once every step is done; else the rows. */
export const recruitSetupView = (setup: NessieRecruitSetup | undefined, agentId: string): RecruitSetupView => {
  if (!setup?.recruitKey || setup.items.length === 0) return { kind: 'none' }
  const rows = setup.items.map((item) => rowOf(item, agentId))
  if (!rows.every((row) => row.done)) return { kind: 'rows', rows }
  const room = setup.items.find((item) => item.kind === 'project_channel')
  return { channelId: room?.kind === 'project_channel' ? room.channelId : null, kind: 'ready' }
}
