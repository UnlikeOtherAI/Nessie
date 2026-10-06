// What the Computers home draws. The shapes are deliberately the page's own —
// a row says what a person needs to decide (is it on, who may use it, what is
// running) rather than echoing the executor record — so the home can be drawn
// over mock data for approval before the facade that fills it exists.

export type ComputerOs = 'linux' | 'macos' | 'windows'

export type ComputerPresence = 'offline' | 'online' | 'paused'

export type ComputerSummary = {
  id: string
  name: string
  os: ComputerOs
  presence: ComputerPresence
  /** When it was last heard from; absent before its first report. */
  lastSeenAt?: string
  /** The agents allowed to use it, by name. */
  agents: string[]
  /** Terminal or coding sessions open on it right now. */
  liveSessions: number
  /** Who shared it, on a computer another person let this reader use. */
  sharedBy?: string
  /** How the team reaches it: "Everyone in Product" or a project's name. */
  via?: string
}

export type ComputersHomeData = {
  yours: ComputerSummary[]
  sharedWithYou: ComputerSummary[]
  team: ComputerSummary[]
  /** Folders an agent edited copies of, waiting for this reader to approve. */
  drafts?: { agent: string; computer: string; count: number }
}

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
