import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState,
  useSyncExternalStore, type ReactNode,
} from 'react'

import { EntryStageSurface } from '../components/overlays/EntryStageSurface'
import {
  createEntryStageStore, type EntryHoldHandle, type EntryHoldOptions, type EntryStageStore,
} from '../lib/entry-stage-store'

/**
 * A wait's way out is drawn where the stage is, above the router and the
 * appearance boundary, so it may use nothing they provide.
 */
type StageStore = EntryStageStore<ReactNode>
type HoldOptions = EntryHoldOptions<ReactNode>

const EntryStageContext = createContext<StageStore | null>(null)
const EntryWayOutContext = createContext(false)

/**
 * The one owner of the waiting surface, above every boundary that can remount
 * the screens beneath it (docs/standards/team-hosts.md, "One waiting surface").
 * Gates say they are waiting with `EntryHold`; the stage draws a single card
 * for all of them and fades it off the app when the last one lets go.
 */
export const EntryStageProvider = ({ children }: { children: ReactNode }) => {
  const [store] = useState(() => createEntryStageStore<ReactNode>())
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  // Holds are taken in the layout effects of the commit that mounts them,
  // after this component rendered. Reading the store again here, before the
  // browser paints, puts the card into the same frame that removes the static
  // one from `index.html`.
  const [, resync] = useReducer((turn: number) => turn + 1, 0)
  const [wayOut, setWayOut] = useState(false)
  useLayoutEffect(() => {
    if (store.getSnapshot() !== snapshot) resync()
  })
  // Whatever is beneath a held stage cannot be seen, so it cannot be used: no
  // pointer, no keyboard focus, nothing for a screen reader to find. Set as
  // the store changes rather than a render later: an overlay that closes with
  // a wait hands focus back in that commit's effects, and the screen it hands
  // it to must already take it.
  const covered = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const cover = () => { covered.current?.toggleAttribute('inert', store.getSnapshot().held) }
    cover()
    return store.subscribe(cover)
  }, [store])
  useEffect(() => {
    // A document restored from the page cache is showing again, not leaving.
    const restored = (event: PageTransitionEvent) => { if (event.persisted) store.arrive() }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [store])
  return (
    <EntryStageContext.Provider value={store}>
      <EntryWayOutContext.Provider value={wayOut}>
        <div className="contents" ref={covered}>{children}</div>
      </EntryWayOutContext.Provider>
      <EntryStageSurface held={snapshot.held} identity={snapshot.identity} worded={snapshot.worded}
        actions={snapshot.actions} departing={snapshot.departing} onRetry={store.retry}
        onSettled={store.settle} onWayOut={setWayOut} />
    </EntryStageContext.Provider>
  )
}

/**
 * "Not ready yet." Rendered by a gate in place of what it guards; it draws
 * nothing itself. `identity` names the team being opened when this wait knows
 * it, `wordless` keeps the status line unfilled, and `actions` is the way out
 * the card offers once the wait has run long, in place of the reload it
 * offers a wait that has none.
 */
export const EntryHold = ({ identity = null, wordless = false, actions }: HoldOptions) => {
  const store = useContext(EntryStageContext)
  const name = identity?.name ?? null
  const imageUrl = identity?.imageUrl ?? null
  const handle = useRef<EntryHoldHandle<ReactNode> | null>(null)
  const options = useRef<HoldOptions>({})
  options.current = { identity: name === null ? null : { name, imageUrl }, wordless, actions }
  useLayoutEffect(() => {
    if (!store) return undefined
    const held = store.hold(options.current)
    handle.current = held
    return () => {
      handle.current = null
      held.release()
    }
  }, [store])
  useLayoutEffect(() => {
    handle.current?.update(options.current)
  }, [actions, imageUrl, name, wordless])
  return null
}

/**
 * Whether the waiting card is offering a way out. An overlay that owns focus
 * for a wait gives it up then, so the keyboard can reach the card's button.
 */
export const useEntryWayOut = (): boolean => useContext(EntryWayOutContext)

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
 * and the app this document was showing does not start again beneath it. If
 * the browser has not gone once the wait has run long, the card's Try again
 * sends it there again.
 */
export const useEntryDeparture = (): ((href: string, options?: { replace?: boolean }) => void) => {
  const store = useContext(EntryStageContext)
  return useCallback((href, options = {}) => {
    const leave = () => {
      if (options.replace) window.location.replace(href)
      else window.location.assign(href)
    }
    // A change of fragment alone loads nothing, so there is nothing to wait for.
    if (store && leavesThisDocument(href)) store.depart(leave)
    else leave()
  }, [store])
}
