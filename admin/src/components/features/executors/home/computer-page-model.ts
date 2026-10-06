// What one computer's page draws, in the page's own terms (see computers-home-model.ts).

import type { ComputerSummary } from './computers-home-model'

export type ComputerSession = {
  agent: string
  id: string
  /** The coding assistant or program in the session. */
  program: string
  startedAt: string
  status: 'done' | 'failed' | 'waiting' | 'working'
  title: string
  /** Who may watch it besides the person who started it. */
  viewers: string[]
}

export type ComputerDetail = ComputerSummary & {
  /** The agents allowed to use it, by name. */
  agents: string[]
  /** What the owner allowed in Nessie Computer on the machine; all empty before the first report. */
  allowed: { apps: string[]; folders: string[]; programs: string[]; websites: string[] }
  /** AI models the computer runs itself, if any. */
  models: string[]
  /** Every agent the reader could allow, with the current answer. */
  agentChoices: Array<{ allowed: boolean; name: string; role: string }>
  sharing: {
    everyoneInTeam: boolean
    owner: string
    people: Array<{ name: string; role: 'admin' | 'use' }>
    projects: string[]
  }
  sessions: ComputerSession[]
  /** Draft folder edits waiting for the reader's approval. */
  drafts: Array<{ agent: string; folders: number; id: string; reviewedAt: string }>
  /** Agents using the computer's local apps for someone right now. */
  inUse: Array<{ agent: string; conversation: string; person: string; until: string }>
  /** Recent work, newest first. */
  history: Array<{ at: string; text: string }>
}
