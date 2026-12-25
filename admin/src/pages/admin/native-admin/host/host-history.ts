import { presentedAdminAddress } from '@nessie/screen-bar'
import type { Location, Navigator, To } from 'react-router-dom'
import type { AdminHostEntry, AdminHostServices } from './contract'

/**
 * The controllers' router history. The native stack owns the entries, so a push or a
 * replace is only forwarded, and the location changes when the stack reports the entry
 * that came of it. This keeps what an address cannot carry: the router state.
 */
export type HostHistory = {
  navigator: Navigator
  /** The native stack is on this entry. */
  arrive(entry: AdminHostEntry): void
  snapshot(): Location
  subscribe(listener: () => void): () => void
}

const MAX_REMEMBERED = 50

export const addressOf = (location: { pathname: string; search: string; hash: string }): string =>
  location.pathname + location.search + location.hash

const pathOf = (to: To, current: Location): { pathname: string; search: string; hash: string } => {
  // `useNavigate` has resolved relative addresses before it calls the navigator.
  if (typeof to !== 'string') {
    return { pathname: to.pathname ?? current.pathname, search: to.search ?? '', hash: to.hash ?? '' }
  }
  const { pathname, search, hash } = new URL(to, 'https://admin.invalid')
  return { pathname, search, hash }
}

export const createHostHistory = (
  first: AdminHostEntry, services: () => Pick<AdminHostServices, 'navigate' | 'back'>,
): HostHistory => {
  const listeners = new Set<() => void>()
  const states = new Map<string, unknown>()
  let expected: { address: string; state: unknown } | null = null
  let entry = first
  /** Where the controllers are: the entry's address, and until they have read it, its one-time part. */
  let address = first.intent ?? first.address
  let revision = 0

  const locate = (): Location => {
    const { pathname, search, hash } = new URL(address, 'https://admin.invalid')
    // A redirect waits for transitions and gives up when the key it started from is gone,
    // so state that replaces state in one entry has to read as a new location.
    const key = revision ? `${entry.key}:${revision}` : entry.key
    return { pathname, search, hash, key, state: states.get(entry.key) ?? null }
  }
  let location = locate()

  const settle = () => {
    location = locate()
    for (const listener of listeners) listener()
  }
  const remember = (key: string, state: unknown) => {
    states.delete(key)
    if (state === null || state === undefined) return
    states.set(key, state)
    const oldest = states.keys().next()
    if (states.size > MAX_REMEMBERED && !oldest.done) states.delete(oldest.value)
  }

  const go = (intent: 'push' | 'replace', to: To, state: unknown) => {
    const target = addressOf(pathOf(to, location))
    // The stack holds the presented address, so taking a one-time part out of the location is no move to it.
    if (intent === 'replace' && presentedAdminAddress(target) === presentedAdminAddress(entry.address)) {
      remember(entry.key, state)
      address = target
      revision++
      settle()
      return
    }
    expected = { address: target, state }
    services().navigate(target, intent)
  }

  return {
    navigator: {
      createHref: to => addressOf(pathOf(to, location)),
      go: delta => { if (delta < 0) services().back() },
      push: (to, state) => go('push', to, state),
      replace: (to, state) => go('replace', to, state),
    },
    arrive: next => {
      const moved = next.key !== entry.key || next.address !== entry.address
      // An instruction runs once. A second link to the screen that is open brings its own and no new visit.
      const instruction = next.key !== entry.key || next.intent !== entry.intent ? next.intent : undefined
      if (moved && expected && presentedAdminAddress(expected.address) === presentedAdminAddress(next.address)) {
        remember(next.key, expected.state)
      }
      if (moved) expected = null
      entry = next
      if (!moved && instruction === undefined) return
      address = instruction ?? next.address
      revision = moved ? 0 : revision + 1
      settle()
    },
    snapshot: () => location,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
