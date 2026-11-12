import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { TeamOpeningCard } from '../../components/primitives/TeamOpeningCard'
import {
  createEntryStageStore, type EntryHoldHandle, type EntryHoldOptions, type EntryIdentity, type EntryStageStore,
} from './entry-stage-store'

export type { EntryIdentity } from './entry-stage-store'

/** A gate handing over to the next one may take a commit; the stage does not blink for it. */
export const ENTRY_STAGE_GRACE_MS = 120
export const ENTRY_STAGE_FADE_MS = 200
/** A wait this long shows its way out. */
export const ENTRY_STAGE_SLOW_MS = 8_000

const EntryStageContext = createContext<EntryStageStore | null>(null)

type Phase = 'hidden' | 'shown' | 'grace' | 'fade'

const EntryWaitingCard = ({ identity, landmark, children }: {
  identity: EntryIdentity | null
  landmark?: boolean
  children?: ReactNode
}) => {
  const { t } = useTranslation('shell')
  return (
    <TeamOpeningCard identity={identity} landmark={landmark} message={t('tenantPortal.openingTeam')}>
      {children}
    </TeamOpeningCard>
  )
}

/**
 * Menus, dialogs and toasts are portalled beside the app's root, outside the
 * content the stage covers. While the stage is up they are covered too, so
 * they are taken out of reach with it — one that opens during the wait as
 * well — and given back when it comes down.
 */
const coverPortals = (stage: HTMLElement): (() => void) => {
  const covered = new Set<Element>()
  const cover = (element: Element): void => {
    if (element.contains(stage) || element.hasAttribute('inert')) return
    element.setAttribute('inert', '')
    element.setAttribute('data-entry-covered', '')
    covered.add(element)
  }
  Array.from(document.body.children).forEach(cover)
  const arrivals = typeof MutationObserver === 'undefined' ? null : new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach((node) => { if (node instanceof Element) cover(node) })
  })
  arrivals?.observe(document.body, { childList: true })
  // The undecorated desktop window draws its controls above a stage that is up.
  document.documentElement.setAttribute('data-entry-stage', '')
  return () => {
    arrivals?.disconnect()
    document.documentElement.removeAttribute('data-entry-stage')
    covered.forEach((element) => {
      element.removeAttribute('inert')
      element.removeAttribute('data-entry-covered')
    })
  }
}

const EntryStageSurface = ({ store }: { store: EntryStageStore }) => {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [phase, setPhase] = useState<Phase>(snapshot.held ? 'shown' : 'hidden')
  const [slow, setSlow] = useState(false)
  const surface = useRef<HTMLDivElement | null>(null)
  const focused = useRef<HTMLElement | null>(null)
  // Derived while rendering, so the card is one element from the first hold to
  // the end of the fade: nothing is committed between a release and its grace.
  if (snapshot.held && phase !== 'shown') setPhase('shown')
  else if (!snapshot.held && phase === 'shown') setPhase('grace')

  useEffect(() => {
    if (phase === 'grace') {
      const timer = window.setTimeout(() => setPhase('fade'), ENTRY_STAGE_GRACE_MS)
      return () => window.clearTimeout(timer)
    }
    if (phase === 'fade') {
      const timer = window.setTimeout(() => setPhase('hidden'), ENTRY_STAGE_FADE_MS)
      return () => window.clearTimeout(timer)
    }
    if (phase === 'hidden') store.settle()
    return undefined
  }, [phase, store])

  const visible = phase !== 'hidden'
  useEffect(() => {
    if (!visible) {
      setSlow(false)
      return undefined
    }
    const timer = window.setTimeout(() => setSlow(true), ENTRY_STAGE_SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [visible])

  const held = snapshot.held
  useLayoutEffect(() => {
    if (!held || !surface.current) return undefined
    // Covered content cannot keep focus. Remember where it was, for a wait
    // that ends back on the same screen — a switch that was refused.
    const active = document.activeElement
    focused.current = active instanceof HTMLElement && active !== document.body ? active : null
    return coverPortals(surface.current)
  }, [held])
  useEffect(() => {
    if (held) return
    const source = focused.current
    focused.current = null
    if (source?.isConnected && (!document.activeElement || document.activeElement === document.body)) {
      source.focus({ preventScroll: true })
    }
  }, [held])

  if (!visible) return null
  return (
    <div className="entry-stage" data-leaving={phase === 'fade' ? 'true' : undefined} ref={surface}>
      <EntryWaitingCard identity={snapshot.identity} landmark={false}>
        {slow && phase === 'shown' ? snapshot.actions : null}
      </EntryWaitingCard>
    </div>
  )
}

const EntryStageContent = ({ store, children }: { store: EntryStageStore; children: ReactNode }) => {
  const held = useSyncExternalStore(store.subscribe, () => store.getSnapshot().held)
  // Whatever is beneath a held stage cannot be seen, so it cannot be used:
  // no pointer, no keyboard focus, and nothing for a screen reader to find.
  return <div className="contents" inert={held}>{children}</div>
}

/**
 * The one owner of the waiting surface, above every boundary that can remount
 * the screens beneath it. Gates say they are waiting with `EntryHold`; the
 * stage draws a single card for all of them and fades it off the app when the
 * last one lets go.
 */
export const EntryStageProvider = ({ children }: { children: ReactNode }) => {
  const [store] = useState(() => createEntryStageStore())
  useEffect(() => {
    // A document restored from the page cache is showing again, not leaving.
    const restored = (event: PageTransitionEvent) => { if (event.persisted) store.arrive() }
    window.addEventListener('pageshow', restored)
    return () => {
      window.removeEventListener('pageshow', restored)
      store.dispose()
    }
  }, [store])
  return (
    <EntryStageContext.Provider value={store}>
      <EntryStageContent store={store}>{children}</EntryStageContent>
      <EntryStageSurface store={store} />
    </EntryStageContext.Provider>
  )
}

/**
 * "Not ready yet." Rendered by a gate in place of what it guards. It draws
 * nothing itself under a stage; with no stage above — an isolated render —
 * it draws the same card in place, so a wait is never invisible.
 */
export const EntryHold = ({ identity = null, actions }: EntryHoldOptions) => {
  const store = useContext(EntryStageContext)
  const options = useRef<EntryHoldOptions>({ identity, actions })
  options.current = { identity, actions }
  const handle = useRef<EntryHoldHandle | null>(null)
  useLayoutEffect(() => {
    if (!store) return undefined
    const held = store.hold(options.current)
    handle.current = held
    return () => {
      handle.current = null
      held.release()
    }
  }, [store])
  useLayoutEffect(() => { handle.current?.update(options.current) })
  if (store) return null
  return <EntryWaitingCard identity={identity} />
}

/**
 * The team this document's address opens, for waits that do not name one.
 * `undefined` leaves what is already known; `null` says there is none.
 */
export const useEntryAddressIdentity = (identity: EntryIdentity | null | undefined): void => {
  const store = useContext(EntryStageContext)
  const known = identity !== undefined
  const name = identity?.name ?? null
  const imageUrl = identity?.imageUrl ?? null
  useLayoutEffect(() => {
    if (store && known) store.nameAddress(name === null ? null : { name, imageUrl })
  }, [store, known, name, imageUrl])
}

const subscribeToNothing = (): (() => void) => () => undefined

/** Whether this document has been told to leave for another address. */
export const useEntryDeparting = (): boolean => {
  const store = useContext(EntryStageContext)
  return useSyncExternalStore(
    store?.subscribe ?? subscribeToNothing,
    () => store?.getSnapshot().departing ?? false,
  )
}

const leavesThisDocument = (href: string): boolean => {
  try {
    const target = new URL(href, window.location.href)
    return target.origin !== window.location.origin || target.pathname !== window.location.pathname
      || target.search !== window.location.search
  } catch {
    return false
  }
}

/**
 * Send the document to another address and keep the waiting card up until it
 * goes. Every team's address is another document, so every way of opening one
 * ends here: the card does not come down between the decision and the unload,
 * and the app this document was showing does not start again beneath it.
 */
export const useEntryDeparture = (): ((href: string, options?: {
  replace?: boolean
  identity?: EntryIdentity | null
}) => void) => {
  const store = useContext(EntryStageContext)
  return useCallback((href, options = {}) => {
    // A change of fragment alone loads nothing, so there is nothing to wait for.
    if (leavesThisDocument(href)) store?.depart(options.identity)
    if (options.replace) window.location.replace(href)
    else window.location.assign(href)
  }, [store])
}
