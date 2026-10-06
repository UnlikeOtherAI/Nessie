// What the Computers screens draw. The shapes are deliberately the screens'
// own — a row says what a person needs to decide (is it on, who may use it,
// what is running) rather than echoing the executor record — so the screens
// can be drawn over mock data for approval before the facade that fills them
// exists.

export type ComputerOs = 'linux' | 'macos' | 'windows'

export type ComputerPresence = 'offline' | 'online' | 'paused'

/** How the reader reaches a computer: they set it up, or someone let them use it. */
export type ComputerAccess =
  | { kind: 'yours' }
  | { by: string; kind: 'person' }
  | { kind: 'team' }
  | { kind: 'project'; name: string }

export type ComputerSummary = {
  access: ComputerAccess
  id: string
  name: string
  os: ComputerOs
  presence: ComputerPresence
  /** When it was last heard from; absent before its first report. */
  lastSeenAt?: string
  /** The agents allowed to use it, by name. */
  agents: string[]
  /** Terminal or coding sessions open on it right now. */
  running: number
}

export type ComputersHomeData = {
  computers: ComputerSummary[]
  /** Folders an agent edited copies of, waiting for this reader to approve. */
  drafts?: { agent: string; computer: string; count: number }
}

/** The reader has set nothing up themselves; machines others shared do not count. */
export const isFirstTime = (data: ComputersHomeData): boolean =>
  !data.computers.some((computer) => computer.access.kind === 'yours')

export type DownloadTarget = {
  version: string
  url: string
  requirement: string
  size: string
}

/** Published with each release; the page reads it rather than carrying URLs. */
export type DownloadsManifest = {
  /** Absent while no signed build is published for that platform. */
  macos?: DownloadTarget
  windows?: DownloadTarget
  homebrew: string[]
  apt: string[]
  dnf: string[]
}

/** Where the page is being read from, which decides what "this computer" means. */
export type ComputersShell =
  | { kind: 'web'; visitorOs?: ComputerOs }
  | { kind: 'desktop'; os: ComputerOs; machineName: string }

export const OS_LABELS: Record<ComputerOs, string> = { linux: 'Linux', macos: 'Mac', windows: 'Windows PC' }

// ---- One computer's page -------------------------------------------------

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
