import type { DevFeatures, DevMachine, DevMachinesResponse, DevPlacementView } from '@nessie/schemas'

import {
  devDoneWork, devEmptyWork, devEnvironments, devOpenWork, devPlacementViews, devSessionLogs, devWorkDetails,
} from './work-data'

/**
 * The answers to Dev's ticket-first reads (`/api/v1/executors/dev/*`, a machine's settings
 * and pause) over the mock values in `./work-data.ts`, shared by the Dev
 * fixtures. Writes change the machines and placements they were given, so a
 * pressed switch, a pause and a pin show their result. `undefined` means the
 * address is not one of these.
 */
export const createDevWorkAnswers = (options: {
  empty: () => boolean
  machines: () => DevMachine[]
  noT3: boolean
  /** The `other_coding_sessions` flag; off, as it is unless UOA turns it on. */
  otherSessions?: boolean
}) => {
  const placements: Record<string, DevPlacementView> = structuredClone(devPlacementViews)
  const missing = (url: string) => new Response(JSON.stringify({
    error: { code: 'NOT_FOUND', message: `Dev fixture has no answer for ${url}` },
  }), { status: 404, headers: { 'content-type': 'application/json' } })

  return (url: string, init?: RequestInit): unknown => {
    // The installed-app fixture answers from a server, where there is no page to take an origin from.
    const origin = typeof window === 'undefined' ? 'http://dev.fixture' : window.location.origin
    const { pathname, searchParams } = new URL(url, origin)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {}
    const machineOf = (id: string) => options.machines().find(machine => machine.id === id)
    if (pathname === '/api/v1/executors/dev/features') {
      return { data: { otherSessions: options.otherSessions ?? false } satisfies DevFeatures }
    }
    if (pathname === '/api/v1/executors/dev/work') {
      return { data: options.empty() ? devEmptyWork : searchParams.get('view') === 'done' ? devDoneWork : devOpenWork }
    }
    const ticket = /^\/api\/v1\/executors\/dev\/work\/([^/]+)$/.exec(pathname)
    if (ticket) return devWorkDetails[ticket[1]!] ? { data: devWorkDetails[ticket[1]!] } : missing(url)
    const log = /^\/api\/v1\/executors\/dev\/sessions\/([^/]+)\/log$/.exec(pathname)
    if (log) {
      const found = devSessionLogs[decodeURIComponent(log[1]!)]
      return found ? { data: searchParams.has('before') ? { ...found, entries: [], olderCursor: null } : found }
        : missing(url)
    }
    if (pathname === '/api/v1/executors/dev/machines') {
      return { data: { machines: options.empty() ? [] : options.machines() } satisfies DevMachinesResponse }
    }
    if (pathname === '/api/v1/executors/dev/machines/t3-sessions') return { data: [] }
    if (pathname === '/api/v1/executors/dev/environments') {
      return { data: options.noT3 ? { environments: [], unregistered: [] } : devEnvironments }
    }
    const placement = /^\/api\/v1\/executors\/dev\/placement\/([^/]+)$/.exec(pathname)
    if (placement) {
      const key = placement[1]!
      const current = placements[key]
      if (!current || (method === 'PUT' && !current.canEdit)) return missing(url)
      if (method === 'PUT') placements[key] = { ...current, placement: body as DevPlacementView['placement'] }
      return { data: placements[key] }
    }
    const settings = /^\/api\/v1\/executors\/([^/]+)\/dev-settings$/.exec(pathname)
    if (settings) {
      const machine = machineOf(settings[1]!)
      if (!machine) return missing(url)
      if (method === 'PUT') machine.settings = { ...machine.settings, ...body }
      return { data: machine.settings }
    }
    const pause = /^\/api\/v1\/executors\/([^/]+)\/dev-pause$/.exec(pathname)
    if (pause) {
      const machine = machineOf(pause[1]!)
      if (!machine) return missing(url)
      if (method === 'DELETE') { machine.pause = null; return new Response(null, { status: 204 }) }
      machine.pause = { pausedAt: new Date().toISOString(), until: (body.until as string | null) ?? null,
        by: { kind: 'person', name: 'Ondrej' } }
      return { data: machine.pause }
    }
    return undefined
  }
}
