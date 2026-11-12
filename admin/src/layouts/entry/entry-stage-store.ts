import type { ReactNode } from 'react'

/** The team a wait is opening, as the waiting card names it. */
export type EntryIdentity = { name: string; imageUrl: string | null }

export type EntryHoldOptions = {
  /** The team being opened, when this wait knows it. Never a guess. */
  identity?: EntryIdentity | null
  /** A way out, offered only once the wait has run long. */
  actions?: ReactNode
}

export type EntryHoldHandle = {
  update: (options: EntryHoldOptions) => void
  release: () => void
}

export type EntryStageSnapshot = {
  /** Something is still waiting, or the document has been told to leave. */
  held: boolean
  identity: EntryIdentity | null
  actions: ReactNode
  /** The document is leaving for another address. */
  departing: boolean
}

export type EntryStageStore = ReturnType<typeof createEntryStageStore>

/** How long a departure holds the stage when the browser never leaves. */
export const DEPARTURE_RELEASE_MS = 30_000

const sameIdentity = (left: EntryIdentity | null, right: EntryIdentity | null): boolean =>
  left === right || (left !== null && right !== null && left.name === right.name && left.imageUrl === right.imageUrl)

/**
 * What the one waiting surface shows, kept outside React so it outlives every
 * fence below it: the appearance boundary and the content fence both unmount
 * the screens that asked for the wait, and the wait must not blink when they do.
 *
 * Each gate that is not ready holds the stage; the stage is up while any hold
 * remains. The team it names only ever becomes better known: a wait that knows
 * the team replaces a blank, and a wait that does not leaves the name another
 * wait supplied. That name is forgotten once the stage has come down. With no
 * wait naming a team, the stage names the one this address opens, when the
 * document knows it. A departure that names where the document is going wins
 * over both for as long as the document is leaving.
 */
export const createEntryStageStore = (options: { releaseMs?: number } = {}) => {
  const holds = new Map<number, EntryHoldOptions>()
  const listeners = new Set<() => void>()
  let nextHold = 1
  /** Named by a wait; forgotten when the stage comes down. */
  let named: EntryIdentity | null = null
  /** Where a departing document is going, when the departure said. */
  let leavingFor: EntryIdentity | null = null
  /** The team this document's address opens, once known. */
  let address: EntryIdentity | null = null
  let departing = false
  let releaseTimer: ReturnType<typeof setTimeout> | null = null
  let snapshot: EntryStageSnapshot = { held: false, identity: null, actions: null, departing: false }

  const publish = (): void => {
    let actions: ReactNode = null
    let fromHolds: EntryIdentity | null = null
    for (const hold of holds.values()) {
      if (hold.identity) fromHolds = hold.identity
      if (hold.actions) actions = hold.actions
    }
    if (fromHolds) named = fromHolds
    const identity = leavingFor ?? named ?? address
    const held = holds.size > 0 || departing
    if (held === snapshot.held && departing === snapshot.departing
      && actions === snapshot.actions && sameIdentity(identity, snapshot.identity)) return
    snapshot = {
      held, departing, actions,
      identity: sameIdentity(identity, snapshot.identity) ? snapshot.identity : identity,
    }
    listeners.forEach((listener) => listener())
  }

  const stopReleaseTimer = (): void => {
    if (releaseTimer) clearTimeout(releaseTimer)
    releaseTimer = null
  }

  const arrive = (): void => {
    stopReleaseTimer()
    if (!departing) return
    departing = false
    leavingFor = null
    publish()
  }

  return {
    getSnapshot: (): EntryStageSnapshot => snapshot,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    hold: (initial: EntryHoldOptions = {}): EntryHoldHandle => {
      const id = nextHold++
      holds.set(id, initial)
      publish()
      return {
        update: (next) => {
          if (!holds.has(id)) return
          holds.set(id, next)
          publish()
        },
        release: () => {
          if (holds.delete(id)) publish()
        },
      }
    },
    /** The team this address opens. A wait that names a team still wins. */
    nameAddress: (team: EntryIdentity | null): void => {
      if (sameIdentity(address, team)) return
      address = team
      publish()
    },
    /**
     * The document is leaving. The stage stays up over whatever renders beneath
     * until the browser goes, comes back from its page cache, or never leaves.
     */
    depart: (destination?: EntryIdentity | null): void => {
      leavingFor = destination ?? null
      departing = true
      stopReleaseTimer()
      releaseTimer = setTimeout(arrive, options.releaseMs ?? DEPARTURE_RELEASE_MS)
      publish()
    },
    /** The document is showing again: a restored page, or a departure that never happened. */
    arrive,
    /** The stage has come down; the next wait starts without the last one's name. */
    settle: (): void => {
      if (snapshot.held || !named) return
      named = null
      publish()
    },
    /** Stops the departure clock. Holds and subscribers are their owners' to release. */
    dispose: stopReleaseTimer,
  }
}
