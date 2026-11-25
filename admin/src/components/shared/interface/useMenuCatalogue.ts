import { useEffect, useSyncExternalStore, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { nativeChromeSuspended, subscribeNativeChromeSuspended } from '../../../navigation/full-bleed-layers'
import { readNativeShellInfo } from '../../../lib/native-shell'
import { siteAgentPageRoots } from '../../../lib/site-agent-page'
import { siteAgentElementInView } from '../../../lib/site-agent-element-refs'
import { isCurrentTeamContent, readTeamContentContext, subscribeTeamContent } from '../../../lib/team-content-context'
import { columnEntries, readMenuColumn } from './menu-column'
import { menuEntryFor } from './menu-entry'

function menuFrame(root: HTMLElement) {
  const box = root.getBoundingClientRect()
  if (nativeChromeSuspended() || !root.isConnected || root.closest('[inert],[hidden],[aria-hidden="true"]') || box.width <= 0 || box.height <= 0
    || box.top < -1 || box.left < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) return null
  if (!siteAgentPageRoots(document).some(layer => layer.contains(root))) return null
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  if (!hit || !root.contains(hit)) return null
  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

export function useMenuCatalogue(root: RefObject<HTMLElement | null>, id: string, label: string) {
  const location = useLocation()
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  useSiteAgentCapabilities(root, [{
    name: 'sidebar_menu_inspect',
    description: 'Read the visible headings, destinations, counts and selection in this menu column.',
    annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: () => {
      const element = root.current
      if (!element || !scope.key || !isCurrentTeamContent(scope)) return { status: 'failed', error: 'current_sidebar_required' }
      const entries = columnEntries(element).filter(row => siteAgentElementInView(element, row)).slice(0, 100)
        .flatMap(row => menuEntryFor(row)?.content ?? [])
      return { status: 'observed', label, entries }
    },
  }], location.key + scope.generation)
  useEffect(() => {
    const element = root.current
    type ShellWindow = Window & { ReactNativeWebView?: { postMessage(data: string): void } }
    const transport = (window as ShellWindow).ReactNativeWebView
    if (readNativeShellInfo()?.menuColumns !== 1 || !transport || !element) return
    const owner = crypto.randomUUID()
    let signature = '', revision = 0, frame = 0
    const post = (data: object) => transport.postMessage(JSON.stringify({ type: 'nessie:menu-column', owner, ...data }))
    const nav = element.querySelector(':scope > nav')
    const presented = (event: Event) => {
      const ack = (event as CustomEvent).detail
      if (signature && ack?.owner === owner && ack.revision === revision && isCurrentTeamContent(scope)) {
        nav?.setAttribute('aria-hidden', 'true')
      }
    }
    const hide = () => {
      nav?.removeAttribute('aria-hidden')
      if (signature) { signature = ''; revision++; post({ retire: true }) }
    }
    const capture = () => {
      if (!scope.key || !isCurrentTeamContent(scope)) return null
      const bounds = menuFrame(element)
      const column = bounds && readMenuColumn(element, id, label)
      return column && { ...column, bounds, signature: JSON.stringify([bounds, column.model]) }
    }
    const publish = () => {
      frame = 0
      const next = capture()
      if (!next) { hide(); return }
      if (signature === next.signature) return
      signature = next.signature
      post({ revision: ++revision, model: next.model, bounds: next.bounds })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(publish) }
    const act = (event: Event) => {
      const action = (event as CustomEvent).detail
      if (!signature || action?.owner !== owner || action.revision !== revision) return
      const now = capture()
      if (!now || now.signature !== signature) { publish(); return }
      if (typeof action.to === 'string') { now.move(action.id, action.to); schedule(); return }
      const button = now.commands.get(action.id)
      if (!button || !element.contains(button)) return
      button.scrollIntoView({ block: 'nearest' })
      button.click()
      schedule()
    }
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden', 'role', 'aria-modal', 'aria-expanded', 'disabled',
        'class', 'style', 'data-menu-state', 'data-menu-expanded'] })
    const size = new ResizeObserver(schedule)
    size.observe(element)
    scope.signal.addEventListener('abort', hide, { once: true })
    const unsuspend = subscribeNativeChromeSuspended(suspended => { if (suspended) hide(); else schedule() })
    element.addEventListener('load', schedule, true)
    window.addEventListener('nessie:menu-presented', presented)
    window.addEventListener('nessie:menu-command', act)
    window.addEventListener('resize', schedule)
    window.addEventListener('transitionend', schedule, true)
    publish()
    return () => {
      hide(); cancelAnimationFrame(frame); mutations.disconnect(); size.disconnect(); scope.signal.removeEventListener('abort', hide)
      unsuspend()
      element.removeEventListener('load', schedule, true)
      window.removeEventListener('nessie:menu-presented', presented)
      window.removeEventListener('nessie:menu-command', act)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('transitionend', schedule, true)
    }
  }, [root, id, label, location.key, scope])
}
