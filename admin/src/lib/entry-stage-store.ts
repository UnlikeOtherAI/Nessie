/** The team a wait is opening, as the waiting card names it. */
export type EntryIdentity = { name: string; imageUrl: string | null }

/**
 * `Actions` is whatever the stage's owner draws for a wait's way out. This
 * module knows nothing about how it is drawn.
 */
export type EntryHoldOptions<Actions> = {
  /** The team being opened, when this wait knows it. Never a guess. */
  identity?: EntryIdentity | null
  /**
   * `identity` is the organisation whose address this is, shown until the
   * team is known: a sign-in finishing on a team's address knows the
   * organisation from the address and the team only once it has signed in.
   * A team named by any wait takes its place; nothing else replaces a name.
   */
  provisional?: boolean
  /**
   * This wait has no words for the person yet: nobody is signed in or
   * arriving, or their language is not settled. The card keeps the message's
   * place unfilled, as the first paint does.
   */
  wordless?: boolean
  /** The gate renders its own recovery screen if this wait expires. */
  hasDeadline?: boolean
  /** A way out for a wait without its own deadline. */
  actions?: Actions
}

export type EntryHoldHandle<Actions> = {
  update: (options: EntryHoldOptions<Actions>) => void
  release: () => void
}

export type EntryStageSnapshot<Actions> = {
  /** Something is still waiting, or the document has been told to leave. */
  held: boolean
  identity: EntryIdentity | null
  /** Some wait has said, in words, that a team is being opened. */
  worded: boolean
  hasDeadline: boolean
  actions: Actions | null
  /** The document is leaving for another address. */
  departing: boolean
  /** The browser was backgrounded while leaving (e.g. a Universal Link opened the native app). */
  redirectedToApp: boolean
}

export type EntryStageStore<Actions> = ReturnType<typeof createEntryStageStore<Actions>>

const sameIdentity = (left: EntryIdentity | null, right: EntryIdentity | null): boolean =>
  left === right || (left !== null && right !== null && left.name === right.name && left.imageUrl === right.imageUrl)

/**
 * What the one waiting surface shows, kept outside React so it outlives every
 * boundary below it: the appearance boundary and the content fence both
 * unmount the screens that asked for the wait, and the wait must not blink
 * when they do.
 *
 * Each gate that is not ready holds the stage; the stage is up while any hold
 * remains. What the card says only ever grows while it is up. The first wait
 * to name a team names it for all of them: the row somebody picked is not
 * replaced by the address they are leaving. An organisation named while its
 * team is not known yet (`provisional`) gives way to that team, once. Once a
 * wait has put the status
 * into words they stay. A wait with nothing to add takes nothing away. Both
 * are forgotten once the stage starts to come down, so a wait that begins
 * while the card is still fading is a new one.
 */
export const createEntryStageStore = <Actions>() => {
  const holds = new Map<number, EntryHoldOptions<Actions>>()
  const listeners = new Set<() => void>()
  let retired = false
  let retryGeneration = 0
  let nextHold = 1
  let named: EntryIdentity | null = null
  let namedProvisionally = false
  let worded = false
  let departing = false
  let redirectedToApp = false
  let departure: ((isCurrent: () => boolean) => void | Promise<void>) | null = null
  let browserDeparture: ((isCurrent: () => boolean) => void | Promise<void>) | null = null
  let snapshot: EntryStageSnapshot<Actions> = {
    held: false, identity: null, worded: false, hasDeadline: false, actions: null,
    departing: false, redirectedToApp: false,
  }

  const publish = (): void => {
    // Preserve the outgoing screen through release, as with its identity.
    let hasDeadline = holds.size === 0 && snapshot.hasDeadline && !retired
    let actions: Actions | null = null
    for (const hold of holds.values()) {
      if (hold.identity && (!named || (namedProvisionally && !hold.provisional))) {
        named = hold.identity
        namedProvisionally = Boolean(hold.provisional)
      }
      if (hold.hasDeadline) hasDeadline = true
      if (!hold.wordless) worded = true
      if (hold.actions !== undefined && hold.actions !== null) actions = hold.actions
    }
    const held = holds.size > 0 || departing
    if (held === snapshot.held && departing === snapshot.departing
      && redirectedToApp === snapshot.redirectedToApp && worded === snapshot.worded
      && hasDeadline === snapshot.hasDeadline && actions === snapshot.actions
      && sameIdentity(named, snapshot.identity)) return
    snapshot = {
      held, departing, redirectedToApp, worded, actions, hasDeadline,
      identity: sameIdentity(named, snapshot.identity) ? snapshot.identity : named,
    }
    listeners.forEach((listener) => listener())
  }

  return {
    /** An account boundary retires all old identities, holds and pending departures. */
    retire: (): void => {
      retired = true
      holds.clear()
      named = null
      namedProvisionally = false
      worded = false
      departing = false
      redirectedToApp = false
      departure = null
      browserDeparture = null
      publish()
    },
    getSnapshot: (): EntryStageSnapshot<Actions> => snapshot,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    hold: (initial: EntryHoldOptions<Actions> = {}): EntryHoldHandle<Actions> => {
      if (retired) return { update: () => undefined, release: () => undefined }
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
    /**
     * The document is leaving, by `leave`. The stage stays up over whatever
     * renders beneath until the browser goes or brings the document back from
     * its page cache. It is never let go on a clock: the session this document
     * held has moved on, so a departure the browser does not make ends in
     * leaving again, not in a screen that carries on beneath a wait nobody
     * can end.
     */
    depart: (
      leave: () => void,
      retry: (isCurrent: () => boolean) => void | Promise<void> = leave,
      openInBrowser?: (isCurrent: () => boolean) => void | Promise<void>,
    ): void => {
      if (retired) return
      departure = retry
      browserDeparture = openInBrowser ?? null
      const changed = !departing || redirectedToApp
      departing = true
      redirectedToApp = false
      if (changed) publish()
      leave()
    },
    /** The browser backgrounded while leaving: a native app likely handled the navigation. */
    markRedirectedToApp: (): void => {
      if (retired || !departing || redirectedToApp) return
      redirectedToApp = true
      publish()
    },
    /** Leave again: the way out of a departure the browser has not made. */
    retry: (): void | Promise<void> => {
      const operation = departure
      const generation = ++retryGeneration
      return operation?.(() => !retired && departing && departure === operation && retryGeneration === generation)
    },
    /** Leave again onto a browser-only path so the native app does not re-intercept it. */
    openInBrowser: (): void | Promise<void> => {
      const operation = browserDeparture ?? departure
      const generation = ++retryGeneration
      return operation?.(
        () => !retired && departing && (browserDeparture ?? departure) === operation && retryGeneration === generation,
      )
    },
    /** The browser's page cache brought the document back: it is showing again, not leaving. */
    arrive: (): void => {
      departure = null
      browserDeparture = null
      if (!departing && !redirectedToApp) return
      departing = false
      redirectedToApp = false
      publish()
    },
    /**
     * No wait took the stage up again and it is coming down: the next wait
     * starts with nothing said. The snapshot is left alone, so the card fades
     * saying what it said.
     */
    settle: (): void => {
      if (holds.size > 0 || departing) return
      named = null
      namedProvisionally = false
      worded = false
    },
  }
}
