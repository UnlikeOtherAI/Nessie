import {
  devSectionForLayout, forwardedAdminAddress, NATIVE_ROOM_RE, NATIVE_UUID_RE, presentedAdminAddress,
} from '@nessie/screen-bar'
import { internalAdminPath } from '../../lib/admin-url'
import { matchSurface } from './surfaces'

/**
 * `besideList` is an iPad or a wide Android screen, where a section's list has a column of its own.
 * `clientsColumn` is a phone held sideways with a large screen, where only Clients has one, as on the web.
 */
export type CoreLayout = { platform: 'ios' | 'android'; besideList: boolean; clientsColumn?: boolean }

/** Whether this tab's list stands in a column beside its screens. */
export const besideIn = (layout: CoreLayout, tab: string): boolean =>
  layout.besideList || (layout.clientsColumn === true && tab === 'comms')

/** The layout one tab's screens are drawn in. */
export const layoutFor = (layout: CoreLayout, tab: string): CoreLayout =>
  besideIn(layout, tab) === layout.besideList ? layout : { ...layout, besideList: true }

/** The same question for an address, before its tab is known: the registry says which section it is in. */
export const layoutAt = (address: string, layout: CoreLayout): CoreLayout =>
  layout.clientsColumn && matchSurface(pathnameOf(address))?.surface.section === 'comms'
    ? layoutFor(layout, 'comms') : layout

export const pathnameOf = (address: string): string => {
  const clean = (address.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '')
  return clean || '/'
}

const PREPARED_MESSAGE_RE = /^\/comms\/outbox\/[^/?#]+/u

export const queryOf = (address: string): string => {
  const [, query = ''] = (address.split('#', 1)[0] ?? '').split(/\?(.*)/s, 2)
  return query
}

/** A session of a person's own T3 Code, from Dev or from its computer's page. */
const isCodingSession = (address: string): boolean => {
  const path = pathnameOf(address)
  const section = devSectionForLayout(path, false)
  return section === 't3Session' || (new URLSearchParams(queryOf(address)).get('source') === 'local-t3'
    && (section === 'session' || /^\/admin\/computers\/[^/]+\/sessions\/[^/]+$/.test(path)))
}

/** The screens a phone draws on T3 Code's own paper, bar included (`T3Chrome.swift`). */
export const wearsT3 = (address: string, tablet: boolean): boolean =>
  !tablet && (pathnameOf(address) === '/dev/sessions' || isCodingSession(address))

/**
 * A task that takes the whole phone: composing a new message, reading and editing one an agent
 * prepared, or a coding session. A tablet keeps its navigation, because its list stays beside them.
 */
export const isFullScreenTaskRoute = (address: string, tablet: boolean): boolean =>
  address === '/channels/new' || (!tablet && (PREPARED_MESSAGE_RE.test(address) || isCodingSession(address)))

/** The same address without a slash at the end of its path, which no table expects. */
const trimmed = (address: string): string =>
  pathnameOf(address) + address.slice((address.split(/[?#]/, 1)[0] ?? '').length)

/** A space is written `%20`: the native screens read a plus as a plus. */
export const withQuery = (path: string, query: URLSearchParams): string =>
  query.size ? `${path}?${query.toString().replace(/\+/g, '%20')}` : path

type Redirect = (address: string, layout: CoreLayout) => string | null

/** A section whose list is the page on a phone opens its first page where the list has its own column. */
const FIRST_PAGES: Readonly<Record<string, string>> = {
  '/comms': '/comms/dashboard',
  '/admin': '/admin/agents',
  '/settings': '/settings/profile',
}

/** Fields the server writes into a link and the screen knows by another name, or not at all. */
const serverFields: Redirect = address => {
  const path = pathnameOf(address)
  const query = new URLSearchParams(queryOf(address))
  // A ticket made from an email says `taskId`; the project screen opens `task`.
  const ticket = query.get('taskId')
  if (ticket && /^\/projects\/[^/]+$/.test(path)) {
    query.delete('taskId')
    query.set('task', ticket)
    return withQuery(path, query)
  }
  // The web reads neither of these and shows the conversation, or the Threads list.
  const ignored = NATIVE_ROOM_RE.test(path) ? 'rootMessageId' : path === '/threads' ? 'threadId' : null
  if (!ignored || !query.has(ignored)) return null
  query.delete(ignored)
  return withQuery(path, query)
}

/**
 * A document, a folder or a space named in a query of the Documents root. The web's root selects it in place; an app
 * opens a screen of its own over whatever the person came from, so Back has somewhere to go.
 */
const documentAddress: Redirect = address => {
  const path = pathnameOf(address)
  const named = /^\/knowledge-base\/pages\/([^/]+)$/.exec(path)?.[1]
  if (!named && path !== '/knowledge-base') return null
  const query = new URLSearchParams(queryOf(address))
  const item = named ? decodeURIComponent(named) : query.get('pageId') || query.get('folder')
  const space = query.get('spaceId')
  if (!item && !space) return null
  for (const field of ['pageId', 'folder', 'spaceId']) query.delete(field)
  return withQuery(item ? `/knowledge-base/pages/${encodeURIComponent(item)}`
    : `/knowledge-base/spaces/${encodeURIComponent(space ?? '')}`, query)
}

/** A project's sources moved to its boards. A link that names one is answered by the screen, which reads its board. */
const projectSources: Redirect = address => {
  const path = pathnameOf(address)
  const query = new URLSearchParams(queryOf(address))
  return /^\/projects\/[^/]+\/settings$/.test(path) && query.get('section') === 'sources' && !query.get('source')
    ? `${path}?section=boards` : null
}

/** The addresses the web router only forwards (`admin/src/router.tsx`). */
const REDIRECTS: readonly Redirect[] = [
  address => pathnameOf(address) === '/' ? '/channels' : null,
  address => pathnameOf(address) === '/channels/threads'
    ? withQuery('/channels/inbox/threads', new URLSearchParams(queryOf(address))) : null,
  forwardedAdminAddress,
  serverFields,
  documentAddress,
  projectSources,
  (address, layout) => layout.besideList ? FIRST_PAGES[pathnameOf(address)] ?? null : null,
]

/** An internal address after the forwards the router would make, or null for anything that is not one. */
export const canonicalAddress = (value: unknown, layout: CoreLayout): string | null => {
  const internal = internalAdminPath(value)
  if (internal === null) return null
  const address = trimmed(internal)
  const at = layoutAt(address, layout)
  try {
    for (const redirect of REDIRECTS) {
      const target = redirect(address, at)
      if (target !== null && target !== address) return target
    }
  } catch { return null /* a page id that is not valid percent-encoding */ }
  return address
}

/**
 * The address a screen, a history entry and a saved session may hold. A
 * pairing code, a sign-in request or a confirmation token opens something
 * once: the controller keeps it for the first showing of that visit
 * (`intentOf`), and it is never written to storage or to a log.
 */
export const publicAddress = (address: string): string => {
  const path = pathnameOf(address)
  if (path.startsWith('/admin/') || path.startsWith('/settings/')) return presentedAdminAddress(trimmed(address))
  const query = new URLSearchParams(queryOf(address))
  // A ringing call is answered once: a cold start must not ring again for it.
  if (path.startsWith('/channels/')) {
    query.delete('incomingCall')
    query.delete('acceptCall')
  }
  // Every fragment the product writes is a one-time instruction, never part of where a screen is.
  return withQuery(address.split(/[?#]/, 1)[0] ?? path, query)
}

/** The call a conversation's address rings for, read from the whole address of a one-time instruction. */
export const callIn = (address: string): { id: string; channel: string; accept: boolean } | null => {
  const [, section, channel] = pathnameOf(address).split('/')
  if (section !== 'channels' || !channel) return null
  const query = new URLSearchParams(queryOf(address))
  const accepted = query.get('acceptCall')
  const id = accepted ?? query.get('incomingCall')
  return id ? { id, channel, accept: accepted !== null } : null
}

/** The sheet that asks for the apps a team requires (`services/required-apps.ts`). The web has a dialog instead. */
export const REQUIRED_APPS = '/required-apps'

/** The message a link asks a conversation to open at. */
export const messageIn = (address: string): string | undefined => {
  const query = new URLSearchParams(queryOf(address))
  const id = query.get('message') ?? query.get('messageId')
  return id && NATIVE_UUID_RE.test(id) ? id : undefined
}
