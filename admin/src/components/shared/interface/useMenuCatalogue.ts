import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { nativeChromeSuspended, subscribeNativeChromeSuspended } from '../../../navigation/full-bleed-layers'
import { readNativeShellInfo } from '../../../lib/native-shell'
import { siteAgentPageRoots } from '../../../lib/site-agent-page'
import { siteAgentElementInView } from '../../../lib/site-agent-element-refs'
import { isCurrentTeamContent, readTeamContentContext, subscribeTeamContent } from '../../../lib/team-content-context'
import { nativeInterfaceOwnsForeground } from '../../../navigation/native-interface-foreground'
import { columnEntries, isPublicMenuEntry, readMenuColumn } from './menu-column'
import { menuEntryFor } from './menu-entry'

function menuFrame(root: HTMLElement) {
  const box = root.getBoundingClientRect()
  if (nativeChromeSuspended() || !root.isConnected || root.closest('[inert],[hidden],[aria-hidden="true"]') || box.width <= 0 || box.height <= 0
    || box.top < -1 || box.left < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) return null
  if (!siteAgentPageRoots(document).some(layer => layer.contains(root))) return null
  const points = [[.5, .5], [.25, .25], [.25, .75], [.75, .25], [.75, .75]] as const
  if (points.some(([x, y]) => {
    const target = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)
    return !root.contains(target)
  })) return null
  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

export function useMenuCatalogue(
  root: RefObject<HTMLElement | null>, nav: RefObject<HTMLElement | null>, id: string, label: string,
) {
  const location = useLocation()
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  // Acknowledging a native presenter hides this navigation from the web accessibility tree and page tools.
  useSiteAgentCapabilities(nav, [{
    name: 'sidebar_menu_inspect',
    description: 'Read the visible headings, destinations, counts and selection in this menu column.',
    annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: () => {
      const element = root.current
      const navigation = nav.current
      if (!element || !navigation || !siteAgentElementInView(element, navigation)
        || nativeInterfaceOwnsForeground() || !scope.key || !isCurrentTeamContent(scope)
        || !siteAgentPageRoots(document).some(layer => layer.contains(navigation))) {
        return { status: 'failed', error: 'current_sidebar_required' }
      }
      const entries = columnEntries(element)
        .filter(row => isPublicMenuEntry(row) && siteAgentElementInView(element, row)).slice(0, 100)
        .flatMap(row => menuEntryFor(row)?.content ?? [])
      return { status: 'observed', label, entries }
    },
  }], location.key + scope.generation)
  useLayoutEffect(() => {
    const element = root.current
    const navigation = nav.current
    const target = window as Window & {
      ReactNativeWebView?: { postMessage(data: string): void }
      __nessieNativeChatEpoch?: number
    }
    const transport = target.ReactNativeWebView
    if (readNativeShellInfo()?.menuColumns !== 1 || !transport || !element || !navigation) return
    const owner = crypto.randomUUID()
    let signature = '', revision = 0, presentedRevision = 0, publishedEpoch = 0, frame = 0
    const post = (data: object) => transport.postMessage(JSON.stringify({
      type: 'nessie:menu-column', owner, generation: scope.generation, epoch: publishedEpoch, ...data,
    }))
    const hide = () => {
      navigation.removeAttribute('aria-hidden')
      navigation.inert = false
      presentedRevision = 0
      if (signature) {
        signature = ''
        if (target.__nessieNativeChatEpoch === publishedEpoch) post({ revision: ++revision, retire: true })
      }
    }
    const capture = () => {
      const epoch = target.__nessieNativeChatEpoch
      if (!epoch || !Number.isSafeInteger(epoch) || epoch < 1 || !scope.key || !isCurrentTeamContent(scope)) return null
      const bounds = menuFrame(element)
      const column = bounds && readMenuColumn(element, navigation, id, label)
      return column && { ...column, bounds, epoch, signature: JSON.stringify([epoch, bounds, column.model]) }
    }
    const publish = () => {
      const next = capture()
      if (!next) { hide(); return }
      if (signature === next.signature) return
      if (next.epoch !== publishedEpoch) hide()
      signature = next.signature
      publishedEpoch = next.epoch
      post({ revision: ++revision, model: next.model, bounds: next.bounds })
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; publish() })
    }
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
      if (presentedRevision !== revision) return
      const current = currentSnapshot(event)
      if (!current || typeof current.detail.id !== 'string') return
      const { detail: { id, to }, snapshot } = current
      if (typeof to === 'string') { snapshot.move(id, to); schedule(); return }
      const button = snapshot.commands.get(id)
      if (!button || !navigation.contains(button)) return
      // The delegate may open a web popover or hand focus to an inline editor.
      navigation.inert = false
      try {
        button.scrollIntoView({ block: 'nearest' })
        flushSync(() => button.click())
      } finally {
        if (presentedRevision && capture()) navigation.inert = true
        else hide()
      }
      schedule()
    }
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden', 'role', 'aria-modal', 'aria-expanded', 'aria-disabled', 'disabled',
        'open', 'popover', 'class', 'style', 'data-menu-state', 'data-menu-expanded', 'data-nessie-private',
        'data-nessie-site-agent-ignore'] })
    const size = new ResizeObserver(schedule)
    size.observe(element)
    scope.signal.addEventListener('abort', hide, { once: true })
    const unsuspend = subscribeNativeChromeSuspended(suspended => { if (suspended) hide(); else schedule() })
    element.addEventListener('load', schedule, true)
    document.addEventListener('toggle', schedule, true)
    document.addEventListener('close', schedule, true)
    window.addEventListener('nessie:menu-presented', presented)
    window.addEventListener('nessie:menu-command', act)
    window.addEventListener('nessie:native-chat-ready', publish)
    window.addEventListener('resize', schedule)
    window.addEventListener('transitionend', schedule, true)
    publish()
    return () => {
      hide(); cancelAnimationFrame(frame); mutations.disconnect(); size.disconnect(); scope.signal.removeEventListener('abort', hide)
      unsuspend()
      element.removeEventListener('load', schedule, true)
      document.removeEventListener('toggle', schedule, true)
      document.removeEventListener('close', schedule, true)
      window.removeEventListener('nessie:menu-presented', presented)
      window.removeEventListener('nessie:menu-command', act)
      window.removeEventListener('nessie:native-chat-ready', publish)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('transitionend', schedule, true)
    }
  }, [root, nav, id, label, location.key, scope])
}
