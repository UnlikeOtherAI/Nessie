// What the Computers screens draw. The shapes are deliberately the screens'
// own — a row says what a person needs to decide (is it on, how they reach it,
// what is running) rather than echoing the executor record — so the screens
// can be drawn over a fixture as well as over the API
// (useComputersHomeData.ts maps one onto the other).

export type ComputerOs = 'linux' | 'macos' | 'windows'

/**
 * Whether it can take work: connected now; connected but paused by its owner
 * on the computer itself; not connected; turned off here in Nessie;
 * disconnected from Nessie for good (someone ended the connection); or it
 * reported a problem.
 */
export type ComputerPresence = 'disconnected' | 'error' | 'offline' | 'online' | 'ownerPaused' | 'paused'

/** Connected now, so "last seen" says nothing: online, or paused on the computer while still connected. */
export const presenceIsConnected = (presence: ComputerPresence): boolean =>
  presence === 'online' || presence === 'ownerPaused'

/**
 * A connected computer whose owner paused it there reads "Paused on the
 * computer"; every other state is what the server's status says. Nessie's own
 * pause ("Turned off") and being offline win, because then the owner's pause
 * is not what stops the work.
 */
export const withOwnerPause = (
  presence: ComputerPresence, record: { ownerPausedAt?: string | undefined; status: string },
): ComputerPresence => (presence === 'online' && record.status === 'online' && record.ownerPausedAt ? 'ownerPaused' : presence)

/** How the reader reaches a computer: they set it up, or someone let them use it. */
export type ComputerAccess =
  | { kind: 'yours' }
  | { by: string; kind: 'person' }
  | { kind: 'team' }
  | { kind: 'project'; name: string }

export type ComputerSummary = {
  access: ComputerAccess
  authorizationRevision?: number
  id: string
  name: string
  /** Absent until the computer reports its platform for the first time. */
  os?: ComputerOs
  presence: ComputerPresence
  /** When it was last heard from; absent before its first report. */
  lastSeenAt?: string
  /** Terminal or coding sessions the reader can open that are running on it now. */
  running: number
  /** The reader's own documents are being kept in step with a folder on it (their computers only). */
  syncing?: boolean
}

export type ComputersHomeData = {
  /** The page of computers on screen. */
  computers: ComputerSummary[]
  /** Every computer the reader may use, across pages. */
  total: number
  /** The reader has set nothing up themselves; machines others shared do not count. */
  firstTime: boolean
  /** Folder edits an agent made on a copy, waiting for this reader to approve. */
  drafts?: { count: number; computer?: string }
}

/** A published installer a stranger can download. */
export type DownloadTarget = {
  url: string
}

/** What may be offered for download; a channel nobody can reach yet is absent. */
export type DownloadsManifest = {
  macos?: DownloadTarget
  windows?: DownloadTarget
  homebrew?: string[]
  apt?: string[]
  dnf?: string[]
}

export const TERMINAL_CHANNELS = ['homebrew', 'apt', 'dnf'] as const
export type TerminalChannel = (typeof TERMINAL_CHANNELS)[number]

/** The terminal installs that are published, in the order the strip offers them. */
export const publishedTerminalChannels = (manifest: DownloadsManifest): TerminalChannel[] =>
  TERMINAL_CHANNELS.filter((channel) => (manifest[channel]?.length ?? 0) > 0)

/**
 * Where the page is being read from, which decides what "this computer" means.
 * `desktop` is Nessie Desktop on a platform where it can connect the computer
 * it runs on itself.
 */
export type ComputersShell =
  | { kind: 'web'; visitorOs?: ComputerOs }
  | { kind: 'desktop'; os: ComputerOs }
