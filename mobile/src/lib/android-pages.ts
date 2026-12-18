export { isAndroidPage } from '@nessie/screen-bar'

export const launchPaths = ['/channels', '/threads', '/unread-messages', '/alerts', '/comms/tasks'] as const
export function launchDestination(path: string | null, push: string | null, selected?: string) {
  if (path !== '/channels' || push || !selected) return null
  return launchPaths.find(value => value === selected && value !== path) ?? null
}

type Target = { kind: string; key: string; address: string; generation: string }
type Owner = { owner: string; routeKey?: string; path: string; generation: string }

/** One document epoch. Neither an old owner nor an old team can regain the surface. */
export class AndroidAdmissions {
  private target?: Target
  private readonly retired = new Set<string>()
  private readonly scopes = new Set<string>()

  move(to: Target) {
    if (!this.scopes.has(to.generation)) this.target = to
  }
  leave() { this.target = undefined }
  retire(owner: string) { this.retired.add(owner) }
  retireScope(scope: string) {
    this.scopes.add(scope)
    if (this.target?.generation === scope) this.leave()
  }
  admits(page: Owner) {
    const to = this.target
    return Boolean(to && to.kind === 'chat' && to.address === page.path && to.key === page.routeKey
      && to.generation === page.generation && !this.retired.has(page.owner) && !this.scopes.has(page.generation))
  }
}
