import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import {
  nativeChromeSuspended, nativeMenuSuspended, onlyWebLayersOpen, subscribeNativeChromeSuspended,
} from '../../../navigation/full-bleed-layers'
import { siteAgentPageRoots } from '../../../lib/site-agent-page'
import { isCurrentTeamContent, readTeamContentContext, subscribeTeamContent } from '../../../lib/team-content-context'
import { useNativeStack } from '../../../navigation/native-stack'

// An iPad shell draws the section's list in a column of its own, so the page keeps its
// copy beside the window (NativeListColumn): there is no place on screen to test.
const inOwnColumn = (root: HTMLElement) => root.closest('[data-nessie-native-list-column]') !== null

// A phone's native stack draws a section's list on a screen of its own.
const onStackScreen = (root: HTMLElement, nativeStack: boolean) =>
  nativeStack && root.closest('.phone-contextual-root') !== null

function catalogueFrame(root: HTMLElement, nativeStack: boolean, beneathDialog: boolean) {
  const box = root.getBoundingClientRect()
  if (!root.isConnected || root.closest('[inert],[hidden],[aria-hidden="true"]')
    || box.width <= 0 || box.height <= 0) return null
  const ownColumn = inOwnColumn(root)
  const contextualStack = onStackScreen(root, nativeStack)
  if (!ownColumn && !contextualStack
    && (box.top < -1 || box.left < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1)) return null
  if (!beneathDialog && !siteAgentPageRoots(document).some(layer => layer.contains(root))) return null
  if (ownColumn) return { left: 0, top: 0, width: box.width, height: box.height }
  if (contextualStack) return { left: box.left, top: box.top, width: box.width, height: box.height }
  const points = [[.5, .5], [.25, .25], [.25, .75], [.75, .25], [.75, .75]] as const
  if (points.some(([x, y]) => {
    const target = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)
    return !root.contains(target)
  })) return null
  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

// All visible menu and form controls share the document observer. A route with a long member list
// has one observer, regardless of how many controls participate in native presentation.
const observers = new Set<() => void>()
let documentObserver: MutationObserver | undefined
function observeDocument(schedule: () => void) {
  observers.add(schedule)
  if (!documentObserver) {
    documentObserver = new MutationObserver(() => { for (const listener of observers) listener() })
    documentObserver.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden', 'role', 'aria-modal', 'aria-expanded', 'aria-disabled', 'disabled',
        'open', 'popover', 'class', 'style', 'data-menu-state', 'data-menu-expanded', 'data-nessie-private',
        'data-nessie-site-agent-ignore', 'data-phone-navigation-layer', 'data-phone-navigation-phase', 'data-loaded', 'src'] })
  }
  return () => {
    observers.delete(schedule)
    if (!observers.size) { documentObserver?.disconnect(); documentObserver = undefined }
  }
}

type Snapshot = { model: object; activate: (id: string) => void; move?: (source: string, to: string) => void }
export type ReadCatalogue = (root: HTMLElement, content: HTMLElement) => Snapshot | null

/** A mounted component retains its command handlers. Native receives only display data and scoped command IDs. */
export function useNativeCatalogue(root: RefObject<HTMLElement | null>, nav: RefObject<HTMLElement | null>,
  kind: 'menu' | 'panel', enabled: boolean, routeKey: string, read: RefObject<ReadCatalogue>) {
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  const nativeStack = useNativeStack()
  const refresh = useRef<(() => void) | null>(null)
  useLayoutEffect(() => { refresh.current?.() })
  useLayoutEffect(() => {
    const element = root.current
    const navigation = nav.current
    const target = window as Window & {
      ReactNativeWebView?: { postMessage(data: string): void }
      __nessieNativeChatEpoch?: number
    }
    const transport = target.ReactNativeWebView
    if (!enabled || !transport || !element || !navigation) return
    const owner = crypto.randomUUID()
    let signature = '', revision = 0, presentedRevision = 0, publishedEpoch = 0, frame = 0
    // Activating a row can change the route, which retires this publisher inside its own
    // press. Whatever the press still does afterwards must not publish under a retired owner:
    // a list that stays on screen would bind the native list to a publisher that hears nothing.
    let retired = false
    const post = (data: object) => transport.postMessage(JSON.stringify({
      type: kind === 'menu' ? 'nessie:menu-column' : 'nessie:channel-panel', owner, routeKey,
      generation: scope.generation, epoch: publishedEpoch, ...data,
    }))
    let unavailableEpoch = 0
    const withdraw = (departing: boolean) => {
      navigation.removeAttribute('aria-hidden')
      navigation.inert = false
      presentedRevision = 0
      const epoch = target.__nessieNativeChatEpoch
      if (signature && epoch === publishedEpoch) {
        post({ revision: ++revision, retire: true, departing })
      } else if (!departing && kind === 'menu' && epoch && unavailableEpoch !== epoch) {
        publishedEpoch = epoch
        post({ revision: ++revision, retire: true })
      }
      signature = ''
      unavailableEpoch = epoch ?? 0
    }
    const hide = () => withdraw(false)
    const suspended = kind === 'menu' ? nativeMenuSuspended : nativeChromeSuspended
    // The app shows the page's dialogs over a list it draws on a screen of its own. The rows still
    // go out, so an update prompt never leaves a section empty; only presses wait for the dialog.
    const beneathDialog = () => kind === 'menu' && onlyWebLayersOpen()
      && (inOwnColumn(element) || onStackScreen(element, nativeStack))
    const capture = () => {
      const beneath = suspended() && beneathDialog()
      if (suspended() && !beneath) return null
      const epoch = target.__nessieNativeChatEpoch
      if (!epoch || !Number.isSafeInteger(epoch) || epoch < 1 || !scope.key || !isCurrentTeamContent(scope)) return null
      const bounds = catalogueFrame(element, nativeStack, beneath)
      const column = bounds && read.current(element, navigation)
      return column && { ...column, bounds, epoch, signature: JSON.stringify([epoch, bounds, column.model]) }
    }
    const publish = () => {
      if (retired) return
      const next = capture()
      if (!next) { hide(); return }
      if (signature === next.signature) return
      if (signature && next.epoch !== publishedEpoch) hide()
      if (presentedRevision) {
        navigation.removeAttribute('aria-hidden')
        navigation.inert = false
        presentedRevision = 0
      }
      unavailableEpoch = 0
      signature = next.signature
      publishedEpoch = next.epoch
      // `ownColumn` tells the shell this is the section's list itself, not a list inside a page.
      post({ revision: ++revision, model: next.model, bounds: next.bounds,
        ...(inOwnColumn(element) ? { ownColumn: true } : null) })
    }
    const schedule = () => {
      if (!retired && !frame) frame = requestAnimationFrame(() => { frame = 0; publish() })
    }
    refresh.current = schedule
    const currentSnapshot = (event: Event) => {
      type Command = { owner: string; epoch: number; revision: number; id?: string; to?: string }
      const detail = (event as CustomEvent<Command>).detail
      if (!signature || detail?.owner !== owner || detail.epoch !== publishedEpoch
        || detail.revision !== revision) return null
      const snapshot = capture()
      if (!snapshot || snapshot.signature !== signature) { publish(); return null }
      return { detail, snapshot }
    }
    const presented = (event: Event) => {
      if (!currentSnapshot(event)) return
      presentedRevision = revision
      const focused = document.activeElement
      if (focused instanceof HTMLElement && navigation.contains(focused)) focused.blur()
      navigation.inert = true
      navigation.setAttribute('aria-hidden', 'true')
    }
    const act = (event: Event) => {
      if (presentedRevision !== revision || suspended()) return
      const current = currentSnapshot(event)
      if (!current || typeof current.detail.id !== 'string') return
      const { detail: { id, to }, snapshot } = current
      if (typeof to === 'string') { snapshot.move?.(id, to); schedule(); return }
      navigation.inert = false
      try { flushSync(() => snapshot.activate(id)) } finally {
        if (retired) { /* The press moved on; the publisher that follows owns this navigation now. */ }
        else if (presentedRevision && capture()) navigation.inert = true
        else hide()
      }
      schedule()
    }
    const stopObserving = observeDocument(schedule)
    const size = new ResizeObserver(schedule)
    size.observe(element)
    scope.signal.addEventListener('abort', hide, { once: true })
    const unsuspend = subscribeNativeChromeSuspended(() => {
      if (suspended() && !beneathDialog()) hide(); else schedule()
    })
    element.addEventListener('load', schedule, true)
    document.addEventListener('toggle', schedule, true)
    document.addEventListener('close', schedule, true)
    window.addEventListener(`nessie:${kind}-presented`, presented)
    window.addEventListener(`nessie:${kind}-command`, act)
    window.addEventListener('nessie:native-chat-ready', publish)
    if (kind === 'panel') document.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    window.addEventListener('transitionend', schedule, true)
    document.addEventListener('animationend', schedule, true)
    document.addEventListener('animationcancel', schedule, true)
    publish()
    return () => {
      refresh.current = null
      withdraw(true); retired = true
      cancelAnimationFrame(frame); stopObserving(); size.disconnect(); scope.signal.removeEventListener('abort', hide)
      unsuspend()
      element.removeEventListener('load', schedule, true)
      document.removeEventListener('toggle', schedule, true)
      document.removeEventListener('close', schedule, true)
      window.removeEventListener(`nessie:${kind}-presented`, presented)
      window.removeEventListener(`nessie:${kind}-command`, act)
      window.removeEventListener('nessie:native-chat-ready', publish)
      if (kind === 'panel') document.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('transitionend', schedule, true)
      document.removeEventListener('animationend', schedule, true)
      document.removeEventListener('animationcancel', schedule, true)
    }
  }, [root, nav, routeKey, scope, kind, enabled, read, nativeStack])
}
