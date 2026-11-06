// What one computer's page draws, in the page's own terms (see computers-home-model.ts).
// `computer-page-data.ts` fills it from the API; the fixture fills it by hand.
// Anything only the computer's administrators may read is `null` for everyone
// else, so the page says who can see it instead of drawing an empty list.

import type {
  FolderSyncConflictResolution, FolderSyncConflictRow, FolderSyncStatusResponse,
  ExecutorSoftwareStatus,
} from '@nessie/schemas'
import type { ComputerAccess, ComputerOs, ComputerSummary } from './computers-home-model'

/** A coding tool or command window open on the computer, or one that was. */
export type ComputerSession = {
  /** The agent driving it, named only when the reader may see that agent. */
  agent: string | null
  /** The reader may watch it: they started it, or someone shared it with them. */
  canOpen: boolean
  /** Close is offered to the person who connected the computer, whom every session acts as, while it is open. */
  canClose: boolean
  /** A close is on its way and the computer has not yet dropped the session. */
  closing: boolean
  /** Found already open on the computer rather than started through Nessie. */
  existing: boolean
  id: string
  /** The coding assistant or program in the session. */
  program: string
  /** Why it stopped or was closed, in words, when the computer said. */
  reason: string | null
  status: 'done' | 'failed' | 'unknown' | 'waiting' | 'working'
  /** A ticket's own work: whose standing access it runs under, and the ticket when the reader can read it. */
  ticket: { author: string | null; href: string | null; title: string | null } | null
  title: string
  /** When the computer last reported on it. */
  updatedAt: string
}

/** What the owner allowed in Nessie Computer on the machine; all empty before the first report. */
export type ComputerAllowed = { apps: string[]; folders: string[]; programs: string[] }

/** A state the three presence words cannot carry, each with a remedy the page states. */
export type ComputerCondition = 'disconnected' | 'error' | 'finishing' | 'unfinished'

export type ComputerLifecycleAction = 'pause' | 'remove' | 'resume' | 'revoke'

export type ComputerHistoryEntry = {
  at: string
  /** The conversation the work came from, when the reader may open it. */
  channelId: string | null
  id: string
  state: 'attention' | 'detached' | 'failed' | 'running' | 'starting' | 'stopped'
  work: 'browser' | 'coding' | 'files'
}

export type ComputerDetail = Omit<ComputerSummary, 'access' | 'os'> & {
  software?: ExecutorSoftwareStatus & { canRequest: boolean; requested: boolean }
  /** How the reader reaches it; null when only its administrators could say. */
  access: ComputerAccess | null
  /** Its platform, once the computer has said; null before its first report. */
  os: ComputerOs | null
  /** The agents allowed to use it, by name (the Computers list does not carry them). */
  agents: string[]
  /** Agents, sharing, its apps and its history are its administrators' to see and change. */
  canManage: boolean
  condition: ComputerCondition | null
  /** What the computer said went wrong, verbatim, when it reported a problem. */
  conditionDetail: string | null
  /** The lifecycle changes open to this reader in the computer's current state. */
  lifecycle: ComputerLifecycleAction[]
  /** What the owner allowed on the machine; null for a reader who does not administer it. */
  allowed: ComputerAllowed | null
  /**
   * AI models the computer runs itself; null when it has no local model
   * connection. An empty list is a connection with nothing ready, which still
   * leads to its controls.
   */
  models: string[] | null
  /** Every agent the reader could allow, with the current answer. */
  agentChoices: Array<{ allowed: boolean; id: string; name: string; role: string | null }> | null
  sharing: {
    everyoneInTeam: boolean
    owner: string
    people: Array<{ id: string; name: string; role: 'admin' | 'use' }>
    projects: Array<{ id: string; name: string }>
    /** Who and what it could still be shared with, in the computer's team. */
    candidates: { people: Array<{ id: string; name: string }>; projects: Array<{ id: string; name: string }> }
  } | null
  sessions: ComputerSession[]
  /**
   * Whether this reader may close the sessions open on it: false for an
   * administrator who did not connect it, null when the reader is not told.
   */
  canCloseSessions: boolean | null
  /** The computer has not yet said which coding sessions are open on it. */
  sessionsUnchecked: boolean
  /** The reader's own folder edits from this computer, waiting for their approval. */
  drafts: Array<{ files: number; id: string; reviewedAt: string }>
  /** Agents using the computer's local apps for someone right now. */
  inUse: Array<{
    agent: string | null
    conversation: { href: string; label: string } | null
    id: string
    person: string
    until: string
  }> | null
  /** Recent work, newest first. */
  history: ComputerHistoryEntry[] | null
  /**
   * Its document sync as this reader is answered: the owner manages it and
   * sees file names, an organisation administrator sees the status. Absent
   * (or null) where sync is not this reader's to see — a shared computer, or
   * a reader the server does not answer — and then the page has no Sync tab.
   */
  sync?: ComputerSync | null
}

/** A computer's document sync, exactly as the API answers it (folder-sync person routes). */
export type ComputerSync = FolderSyncStatusResponse

/** The changes the Sync tab asks for; the container does them. */
export type ComputerSyncActions = {
  onAllow: (includeSensitive: boolean) => void
  onHeldDeletes: (batchId: string, decision: 'confirm' | 'restore') => void
  onOpenDocument: (pageId: string) => void
  onResolve: (conflict: FolderSyncConflictRow, resolution: FolderSyncConflictResolution) => void
  onTransition: (change: 'disable' | 'pause' | 'reauthorize' | 'resume') => void
  /** A change is on its way; the buttons wait for it. */
  pending: boolean
}

export type ComputerSharingChange =
  | { kind: 'person'; role: 'admin' | 'use' | null; userId: string }
  | { enabled: boolean; kind: 'project'; projectId: string }
  | { enabled: boolean; kind: 'team' }

/** What the page asks for; the container does it, and the fixture ignores it. */
export type ComputerPageActions = {
  onSoftwareUpdate?: () => void
  softwareUpdatePending?: boolean
  softwareUpdateError?: boolean
  onCloseSession: (sessionId: string) => void
  onEndUse: (leaseId: string) => void
  onLifecycle: (action: ComputerLifecycleAction) => void
  onOpenSession: (sessionId: string) => void
  /** The new name everyone sees in Nessie, from pressing the name and typing; absent for a reader who cannot. */
  onRename?: (name: string) => void
  onReviewDraft: (draftId: string) => void
  onSetAgent: (agentId: string, allowed: boolean) => void
  onShare: (change: ComputerSharingChange) => void
  /** Present only where the local AI models have controls to show. */
  onManageModels?: () => void
  /** Present only inside Nessie Desktop, which can start and stop this computer's program. */
  onOpenDevice?: () => void
  /** Present wherever the page shows the computer's document sync. */
  sync?: ComputerSyncActions
}
