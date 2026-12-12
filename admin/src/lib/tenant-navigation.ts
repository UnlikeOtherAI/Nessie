import { isDesktopApp } from './desktop'
import { isReactNativeWebView } from './native-shell'
import { teamAddressPath } from './team-path'

/**
 * Browser teams live at verified organisation/team addresses. Changing either
 * the origin or team prefix replaces the document so the router's basename
 * stays fixed. Native shells and local installs keep their existing routes.
 * A hosted team without an address cannot render under another team's URL.
 */

export const TEAM_LANDING_PATH = '/channels'

export type TeamSwitchDestination =
  /** Move the top-level document to another origin. */
  | { kind: 'document'; href: string }
  /** Stay on this origin and navigate with the router. */
  | { kind: 'in-app'; path: string }
  /** Nowhere better to go: this host cannot show the app and nothing else is known. */
  | { kind: 'none' }

export const isNativeShell = (): boolean => isDesktopApp() || isReactNativeWebView()

export const parseAbsoluteUrl = (url: string | null | undefined): URL | null => {
  if (!url) return null
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/** The pure decision; `resolveTeamSwitchDestination` supplies the team's address. */
export const teamSwitchDestination = ({
  canonicalOrigin,
  currentHost,
  currentHostIsTenant,
  currentHostServesApp,
  currentPath,
  currentTeamPrefix = '',
  inNativeShell,
  landingPath = TEAM_LANDING_PATH,
  teamUrl,
}: {
  /** The product's own origin (`signInOrigin`), used only where this host cannot show the app. */
  canonicalOrigin: string | null
  currentHost: string
  /**
   * Whether this hostname belongs to a tenant — an organisation portal or a
   * team address — rather than being the product's own origin. A tenant host
   * may serve the app and still be the wrong place to stay.
   */
  currentHostIsTenant: boolean
  /** False on an organisation portal, which renders the portal for every path. */
  currentHostServesApp: boolean
  /** Preserve a cold link only on the validated same-host team address. */
  currentPath?: string
  currentTeamPrefix?: string
  inNativeShell: boolean
  /** Where in the team to land; the team landing unless the caller has somewhere it must go. */
  landingPath?: string
  /** The team's own address from `/api/hosts/address`, or null. */
  teamUrl: string | null
}): TeamSwitchDestination => {
  const team = inNativeShell ? null : parseAbsoluteUrl(teamUrl)
  if (team) {
    const destination = new URL(teamAddressPath(team, landingPath), team.origin).href
    if (team.host !== currentHost || team.pathname.replace(/\/$/, '') !== currentTeamPrefix) {
      return { kind: 'document', href: destination }
    }
    // Already at the team's own address: the URL is right, so routing is.
    if (currentHostServesApp) return { kind: 'in-app', path: landingPath }
    // The portal can be the fallback for a failed host/team read. The
    // authoritative address lookup now says this host opens the picked team;
    // reload it so the gate resolves again and verifies the session here.
    const resumed = new URL(currentPath ?? landingPath, team.origin)
    return { kind: 'document', href: resumed.origin === team.origin
      ? resumed.href : new URL(landingPath, team.origin).href }
  }
  // Native shells and installs without tenant addressing route locally.
  if (currentHostServesApp && (inNativeShell || (!currentHostIsTenant && !canonicalOrigin))) {
    return { kind: 'in-app', path: landingPath }
  }

  // Browser storage belongs to an origin: a successful switch here cannot
  // prove which account/team the canonical origin would restore. A portal
  // must have a verified team address before leaving, rather than silently
  // opening another team's already-stored session there.
  if (!currentHostServesApp && !inNativeShell) return { kind: 'none' }

  const canonical = parseAbsoluteUrl(canonicalOrigin)
  if (canonical) {
    return { kind: 'document', href: new URL(inNativeShell ? landingPath : '/', canonical.origin).href }
  }
  // Without a verified destination, keep the tenant closed.
  return { kind: 'none' }
}

/**
 * The decision with the lookup attached. A native shell is never going to
 * follow a team's address, so it does not ask for one.
 */
export const resolveTeamSwitchDestination = async ({
  fetchTeamUrl,
  inNativeShell,
  ...facts
}: {
  canonicalOrigin: string | null
  currentHost: string
  currentHostIsTenant: boolean
  currentHostServesApp: boolean
  currentPath?: string
  currentTeamPrefix?: string
  fetchTeamUrl: () => Promise<string | null>
  inNativeShell: boolean
  landingPath?: string
}): Promise<TeamSwitchDestination> =>
  teamSwitchDestination({
    ...facts,
    inNativeShell,
    teamUrl: inNativeShell ? null : await fetchTeamUrl(),
  })

/**
 * Where a native shell goes when its top-level document is already on a tenant
 * host, or null to stay.
 *
 * The entry points above keep a native shell off tenant hosts, but a shell can
 * still arrive on one — a link opened in the window, an older admin bundle, a
 * path nobody has guarded yet — and nothing brought it back. There every IPC
 * call is refused, so the macOS title bar stops dragging the window and the
 * deep-link bridge fails until the app is relaunched. A team host serves the
 * app, so the same route opens on the canonical origin. An organisation's
 * address serves it too for somebody with one team there, so a route on it is
 * kept the same way; its bare root is the portal, which has no route of its
 * own, so that lands on the team landing.
 */
export const nativeShellRecoveryHref = ({
  canonicalOrigin,
  currentUrl,
  hostKind,
  inNativeShell,
}: {
  /** The product's own origin (`signInOrigin`). */
  canonicalOrigin: string | null
  currentUrl: string
  /** What `/api/hosts/resolve` said this hostname is; null for an ordinary host. */
  hostKind: 'organisation' | 'team' | null
  inNativeShell: boolean
}): string | null => {
  if (!inNativeShell || !hostKind) return null
  const canonical = parseAbsoluteUrl(canonicalOrigin)
  const current = parseAbsoluteUrl(currentUrl)
  if (!canonical || !current || canonical.host === current.host) return null
  const pathname = hostKind === 'organisation'
    ? `/${current.pathname.split('/').slice(2).join('/')}` : current.pathname
  const path = pathname !== '/'
    ? `${pathname}${current.search}${current.hash}` : TEAM_LANDING_PATH
  return new URL(path, canonical.origin).href
}

/**
 * Whether a stored tenant return address may be navigated to.
 *
 * `target` has already passed `parseTenantReturn`. In a native shell it is
 * dropped: the person is signed in on the canonical origin, which is the only
 * origin the shell's bridge works on, and that is where they stay.
 */
export const tenantReturnDestination = ({
  inNativeShell,
  target,
}: {
  inNativeShell: boolean
  target: string | null
}): string | null => (inNativeShell ? null : target)
