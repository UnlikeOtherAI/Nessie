/**
 * The Dev addresses the app draws natively. The names match `DevSection` in
 * ios/DevRoute.swift and `NATIVE_DEV_SECTIONS` in
 * admin/src/navigation/native-dev-routes.ts; the shell advertises them as
 * `window.__nessieNativeShell.nativeDev`.
 */
export const DEV_SECTIONS = ['work', 'ticket', 'sessionLog', 'machines', 'machine', 't3Session'] as const
export type DevSection = typeof DEV_SECTIONS[number]

export type DevRoute =
  | { section: 'work'; done: boolean }
  | { section: 'ticket'; taskId: string }
  | { section: 'sessionLog'; taskId: string; sessionId: string }
  | { section: 'machines' }
  | { section: 'machine'; machineId: string }
  | { section: 't3Session'; executorId: string; threadId: string }

const decode = (segment: string): string => {
  try { return decodeURIComponent(segment) } catch { return segment }
}

/**
 * The screen that draws an address, or null when the page keeps it. The
 * Machines pages keep tabs the app does not draw (live load, a computer's own
 * sessions): those are the same address with another `view`.
 */
export function parseDevRoute(address: string): DevRoute | null {
  if (!address.startsWith('/') || address.includes('#')) return null
  const [pathname = '', search = ''] = address.split('?', 2)
  if (pathname.includes('//')) return null
  const parts = pathname.split('/').filter(Boolean)
  const query = search ? search.split('&').map(pair => pair.split('=', 2)) : []
  if (parts[0] !== 'dev') return null
  if (
    parts.length === 3
    && parts[1] !== 'work'
    && parts[1] !== 'machines'
    && parts[1] !== 'computers'
    && query.length === 1
    && query[0]?.[0] === 'source'
    && decode(query[0]?.[1] ?? '') === 'local-t3'
  ) {
    return { section: 't3Session', executorId: decode(parts[1]!), threadId: decode(parts[2]!) }
  }
  if (query.some(([name]) => name !== 'view') || query.length > 1) return null
  const view = query[0] ? decode(query[0][1] ?? '') : null
  if (parts[1] === 'work') {
    if (parts.length === 2) return view === null || view === 'open' || view === 'done'
      ? { section: 'work', done: view === 'done' } : null
    if (view !== null) return null
    if (parts.length === 3) return { section: 'ticket', taskId: decode(parts[2]!) }
    if (parts.length === 5 && parts[3] === 'sessions') {
      return { section: 'sessionLog', taskId: decode(parts[2]!), sessionId: decode(parts[4]!) }
    }
    return null
  }
  if (parts[1] === 'machines' && parts.length === 2) {
    return view === null || view === 'capacity' ? { section: 'machines' } : null
  }
  // A computer's page opens on its monitor, so only its Availability tab is the app's.
  if (parts[1] === 'computers' && parts.length === 3) {
    return view === 'availability' ? { section: 'machine', machineId: decode(parts[2]!) } : null
  }
  return null
}

export const devTicketPath = (taskId: string): string => '/dev/work/' + encodeURIComponent(taskId)

export const devSessionLogPath = (taskId: string, sessionId: string): string =>
  devTicketPath(taskId) + '/sessions/' + encodeURIComponent(sessionId)

/** A computer's page on one of its tabs. Only `availability` is drawn by the app. */
export const devMachinePath = (machineId: string, view = 'availability'): string =>
  '/dev/computers/' + encodeURIComponent(machineId) + '?view=' + view
