// Where a document opens, asked before the router exists
// (docs/standards/admin/first-load.md).
//
// `main.tsx` starts the conversation screen's code beside the language when
// the address will land in Channels. The router cannot answer yet: its
// basename is the team's path, which the host lookup names later. The surface
// registry can. It classifies every route in the route table and is held
// total against it (`surfaces.ts`), so the answer comes from the same rows the
// navigation stack reads, never from the look of the address.

import { parseTeamInterface } from '@nessie/schemas'
import { matchPath } from 'react-router-dom'
import { readNativeShellInfo, supportsNativeChat } from '../lib/native-shell'
import { readStartupSession, type StartupSession } from '../providers/session-startup'
import { OUTSIDE_STACK_PATHS, matchSurface, normalizeNavigationPathname } from './surfaces'

type Opening = 'channels' | 'elsewhere' | 'unknown'

const openingOf = (pathname: string): Opening => {
  const surface = matchSurface(pathname)?.surface
  // The landing redirect (`/`) is a Channels row too: it forwards there.
  if (surface) return surface.section === 'channels' ? 'channels' : 'elsewhere'
  // Sign-in, the public pages and the embedded ones have no row: they are
  // the registry's list of screens outside the shell.
  const outsideShell = OUTSIDE_STACK_PATHS.some((path) => path !== '*' && matchPath(path, pathname) !== null)
  return outsideShell ? 'elsewhere' : 'unknown'
}

/** Whether an address is a screen of the Channels section, under a team's path or without one. */
export const opensInChannels = (pathname: string): boolean => {
  const address = normalizeNavigationPathname(pathname)
  const opening = openingOf(address)
  if (opening !== 'unknown') return opening === 'channels'
  // No route answers the address as written, so its first segment is the
  // router's basename (a team's path, or the folder the app is served from)
  // and the route is what follows it.
  return openingOf(address.replace(/^\/[^/]+/, '') || '/') === 'channels'
}

/**
 * Whether this document will land on a conversation: it opens in Channels,
 * the device has not been signed out, and the team is not known to be a
 * family, whose Channels addresses forward to its own screens
 * (`SectionFeatureGate`). A startup that is still restoring its session
 * counts, because waiting to find out is the delay this avoids.
 */
export const landsInChannels = (
  pathname: string = window.location.pathname,
  readStartup: () => Pick<StartupSession, 'me' | 'sessionState'> = readStartupSession,
): boolean => {
  if (!opensInChannels(pathname)) return false
  // Native chat shells draw Channels and conversations natively, and a phone
  // landing on the Channels root opens the menu first rather than ChannelsPage
  // (which AdminShellLayout still preloads once idle).
  const nativeShell = readNativeShellInfo()
  if (nativeShell) {
    if (supportsNativeChat(nativeShell)) return false
    const address = normalizeNavigationPathname(pathname)
    if (nativeShell.formFactor === 'phone' && (address === '/' || address === '/channels')) return false
  }
  const startup = readStartup()
  return startup.sessionState !== 'unauthenticated'
    && parseTeamInterface(startup.me?.context.teamInterface) !== 'family'
}
