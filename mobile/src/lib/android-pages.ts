import { ANDROID_PAGE_HANDOFF_MS, isComposeSheet } from '@nessie/screen-bar'
export { isAndroidPage, isComposePage } from '@nessie/screen-bar'

export const launchPaths = ['/channels', '/threads', '/unread-messages', '/alerts', '/comms/tasks'] as const
export function launchDestination(path: string | null, push: string | null, selected?: string) {
  if (path !== '/channels' || push || !selected) return null
  return launchPaths.find(value => value === selected && value !== path) ?? null
}

/** An offline shell can display its own recovery page without ever sending
 * a route or an entry-ready event. It must remain reachable on cold start. */
export function androidLaunchTimeout(mounted: boolean, entryReady: boolean, path: string | null) {
  if (!mounted) return null
  if (path === '/channels') return ANDROID_PAGE_HANDOFF_MS
  return entryReady || path ? 4500 : 12000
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
