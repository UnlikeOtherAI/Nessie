import { ANDROID_PAGE_HANDOFF_MS, isComposePage, isComposeSheet } from '@nessie/screen-bar'
export { isAndroidPage, isComposePage } from '@nessie/screen-bar'

/** A mounted Channels page owns its read deadline and Retry. Keep cached taps
 * and push acknowledgement behind the later directory-ready signal. */
export function androidMountTimedOut(
  page: { owner: string; address: string }, activeOwner?: string, mountedDirectory?: string,
) {
  return activeOwner === page.owner && !(page.address === '/channels' && mountedDirectory === page.owner)
}

/** Native menu roots are local to restoration. Admin owns its normal menu once mounted. */
export function returningTab(key: string | undefined) {
  switch (key) {
    case 'channels': return '/channels'
    case 'comms': return '/comms'
    case 'dev': return '/dev'
    case 'projects': return '/projects'
    default: return undefined
  }
}

export function returningMenu(address: string) {
  const root = address.split(/[/?]/, 2)[1]
  if (root === 'dev') return 'dev'
  if (root === 'projects') return 'projects'
  return ['comms', 'calendar', 'mail'].includes(root ?? '') ? 'comms' : undefined
}

/** The Channels menu emits action IDs, while Clients emits addresses. Both
 * go through the same native route and fresh section permission checks. */
export function returningCreation(action: string) {
  if (action === 'message') return '/channels/new'
  if (action === 'channel' || action === 'project' || action === 'ticket') return '/compose/' + action
  const project = /^channel:([a-zA-Z0-9_-]+)$/.exec(action)?.[1]
  return project ? '/compose/channel?projectId=' + project : undefined
}

export function returningSection(address: string, tablet: boolean) {
  if (address === '/account-menu') return 'channels'
  if (address === '/comms' || address === '/dev' || address === '/projects') return returningMenu(address)
  if (!isComposePage(address, tablet)) return undefined
  const [path, query] = address.split('?', 2)
  const params = new URLSearchParams(query)
  if (params.has('team') || params.has('teamId') || params.has('organizationId')) return undefined
  const area = path?.split('/')[1] ?? ''
  if (isComposeSheet(address)) {
    if (area !== 'compose') return undefined
    return path?.startsWith('/compose/clients-') ? 'comms' : 'channels'
  }
  if (['channels', 'alerts', 'threads', 'unread-messages'].includes(area)) return 'channels'
  return returningMenu(address)
}

/** Follow the same replacement rules as the mounted Clients and Dev presenters.
 * Query changes update a list in place. Returning to an existing entry unwinds to it. */
export function recordNativeDestination(stack: string[], address: string) {
  const current = stack.at(-1)
  const path = address.split('?', 1)[0]
  if (current && returningMenu(address) && current.split('?', 1)[0] === path) stack.pop()
  const at = stack.lastIndexOf(address)
  if (at >= 0) stack.splice(at)
  stack.push(address)
  if (stack.length > 40) stack.splice(1, 1)
}

export const launchPaths = ['/channels', '/threads', '/unread-messages', '/alerts', '/comms/tasks'] as const
export function launchDestination(path: string | null, push: string | null, selected?: string) {
  if (path !== '/channels' || push || !selected) return null
  return launchPaths.find(value => value === selected && value !== path) ?? null
}

/** A tab can move or disappear between the cached dock and the authorized
 * navigation message. Never reinterpret an old index using the new order. */
export function launchTab(tabs: readonly { key: string }[], key: string, push?: string | null) {
  return push ? -1 : tabs.findIndex(tab => tab.key === key)
}

/** The cached surface can lag a healthy native session under startup load. */
export function androidLaunchFallback(
  mounted: boolean, returning: boolean, menuPainted: boolean, rotating: boolean, hasPage: boolean,
) {
  if (mounted || rotating || (returning && (menuPainted || hasPage))) return null
  return returning ? { native: true, delay: 4000 } : { native: false, delay: 700 }
}

/** Document startup is bounded by useNativeBootRecovery, including a hung request,
 * a blank document and retry. Entry-ready only means the loading UI mounted.
 * Start a separate handoff deadline once Channels can actually issue a grant. */
export function androidLaunchTimeout(mounted: boolean, path: string | null) {
  return mounted && path === '/channels' ? ANDROID_PAGE_HANDOFF_MS : null
}

// Compose can own a page before the hosted screen bar publishes its new section.
// Resolve the tab against the authorized order, retaining shortcuts and unrelated overlays.
export function androidPageTab(
  tabs: readonly { key: string }[], index: number, address: string | undefined,
) {
  const area = address?.split(/[/?]/, 2)[1]
  const section = area === 'alerts' || area === 'threads' || area === 'unread-messages'
    ? 'channels' : area === 'mail' || area === 'calendar' ? 'comms' : area
  if (section !== 'channels' && section !== 'comms' && section !== 'dev'
    && section !== 'admin' && section !== 'projects' && section !== 'knowledge-base') return index
  const next = tabs.findIndex(tab => tab.key === section)
  return next === -1 ? index : next
}

/** Whether a destination address belongs to a given tab key (for immediate tab-switch handoff). */
export function addressMatchesTab(
  address: string | null | undefined, tabKey: string, tabPath?: string,
): boolean {
  if (!address) return false
  const clean = (address.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '') || '/'
  if (tabPath) {
    const cleanTab = (tabPath.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '') || '/'
    if (clean === cleanTab || clean.startsWith(`${cleanTab}/`)) return true
  }
  if (tabKey === 'channels') {
    return clean === '/channels' || clean.startsWith('/channels/')
      || clean === '/threads' || clean === '/unread-messages' || clean === '/alerts'
  }
  if (tabKey === 'comms') {
    return clean === '/comms' || clean.startsWith('/comms/')
      || clean === '/mail' || clean.startsWith('/mail/')
      || clean === '/calendar' || clean.startsWith('/calendar/')
  }
  if (tabKey === 'projects') return clean === '/projects' || clean.startsWith('/projects/')
  if (tabKey === 'knowledge') return clean === '/knowledge-base' || clean.startsWith('/knowledge-base/')
  if (tabKey === 'dev') return clean === '/dev' || clean.startsWith('/dev/')
  if (tabKey === 'finance') return clean === '/finance' || clean.startsWith('/finance/') || clean === '/admin/finance'
  if (tabKey === 'admin') return (clean === '/admin' || clean.startsWith('/admin/')) && clean !== '/admin/finance'
  if (tabKey === 'search') return clean === '/search'
  if (tabKey === 'tables') return clean === '/tables' || clean.startsWith('/tables/')
  if (tabKey.startsWith('project:')) {
    const prefix = `/projects/${tabKey.slice('project:'.length)}`
    return clean === prefix || clean.startsWith(`${prefix}/`)
  }
  return false
}

// A hosted menu starts after the web rail. A native detail uses the bottom
// navigation instead, so the list can occupy that rail's share of the width.
export function androidPageColumns(
  address: string | undefined, available: number, listRight?: number, menu?: { left: number; width: number },
  percent?: number,
) {
  const single = { channelsWidth: 0, menuWidth: 0 }
  if (!address || available < 720) return single
  const path = address.split('?')[0].replace(/\/$/, '')
  const clamp = (width: number) => Math.round(Math.min(available * 0.4, Math.max(280, width)))
  if (path.startsWith('/channels/') || ['/threads', '/alerts', '/unread-messages'].includes(path)) {
    return { ...single, channelsWidth: clamp(listRight || available / 3) }
  }
  if (path === '/channels' || !menu || menu.width <= 0) return single
  return { ...single, menuWidth: clamp(percent === undefined ? menu.left + menu.width : available * percent / 100) }
}

type Target = { kind: string; key: string; address: string; generation: string }
type Owner = { owner: string; routeKey?: string; path: string; generation: string; sheetFor?: string }

/** One document epoch. Neither an old owner nor an old team can regain the surface. */
export class AndroidAdmissions {
  private target?: Target
  private readonly retired = new Set<string>()
  private readonly scopes = new Set<string>()

  move(to: Target) {
    if (!this.scopes.has(to.generation)) this.target = to
  }
  leave() { this.target = undefined }
  matches(column: { generation?: string; routeKey?: string }) {
    return Boolean(this.target && this.target.generation === column.generation && this.target.key === column.routeKey)
  }
  retire(owner: string) { this.retired.add(owner) }
  retireScope(scope: string) {
    this.scopes.add(scope)
    if (this.target?.generation === scope) this.leave()
  }
  presented(page: Owner | undefined, painted: string | null) {
    return page !== undefined && !page.sheetFor && page.owner === painted && this.admits(page)
  }
  admits(page: Owner) {
    const to = this.target
    if (!to || to.generation !== page.generation || this.retired.has(page.owner) || this.scopes.has(page.generation)) {
      return false
    }
    if (page.sheetFor !== undefined) return to.key === page.sheetFor && isComposeSheet(page.path)
      && page.routeKey === page.path.split('?')[0]
    return to.kind === 'chat' && to.address === page.path && to.key === page.routeKey
  }
}
