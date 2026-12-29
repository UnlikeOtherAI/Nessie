import { focusManager, type QueryClient } from '@tanstack/react-query'
import { executorKeys } from '../../src/facades/executors/keys'

/**
 * Dev's New session over the fixture (docs/standards/dev-section.md →
 * "Starting a session"): what the computer offers its pairing owner, the start
 * and the reads that follow it, and the Close on the session it opened. Off
 * unless the page names `start=`, so every other Dev picture is the reader who
 * did not pair the computer and sees no New session at all.
 *
 * - `start=ready` offers two folders; `start=<reason>` says why it cannot.
 * - `outcome=` is what the start comes to: `started` (default), `approval`,
 *   `refused`, `folder-unreachable` or `busy`.
 */
const params = new URLSearchParams(window.location.search)
const start = params.get('start')
const outcome = params.get('outcome') ?? 'started'
const hasCatalog = params.has('catalog')
const CHANNEL = '44444444-0000-4000-8000-000000000001'
export const STARTED_SESSION = '55555555-0000-4000-8000-000000000001'

/** What the journey reads back: every start body sent, the reads, and the Close. */
export const sessionStarts = {
  bodies: [] as Array<Record<string, unknown>>, closes: [] as Array<Record<string, unknown>>, reads: 0, optionReads: 0,
}
Object.assign(window, { sessionStarts })

let options = params.get('options')
export const installSessionChoices = (client: QueryClient, executorId: string) => {
  if (!options) return
  // Hold the poll so only the manual refresh or the visible Retry consumes a response.
  focusManager.setFocused(false)
  Object.assign(window, {
    refreshSessionChoices: (next: string) => {
      options = next
      return client.refetchQueries({ queryKey: executorKeys.sessionStartOptions(executorId), exact: true })
    },
  })
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json' }, status,
})

export const answerSessionStart = (url: string, init?: RequestInit): unknown => {
  if (!start) return url.includes('/coding-sessions/start-options')
    ? json(404, { error: { code: 'EXECUTOR_NOT_FOUND', message: 'Executor not found.' } }) : undefined
  const executorId = url.split('/')[4] ?? ''
  if (url.endsWith('/coding-sessions/start-options')) {
    sessionStarts.optionReads += 1
    if (options === 'retry') {
      options = 'ready'
      return json(503, { error: { code: 'UNAVAILABLE', message: 'Fixture choices unavailable.' } })
    }
    if (options === 'offline') return { data: { rootNames: [], unavailable: 'computer_offline' } }
    if (options === 'gone') return json(404, { error: { code: 'EXECUTOR_NOT_FOUND', message: 'Not found.' } })
    const rootNames = options === 'removed' ? ['nessie'] : ['nessie', 'web']
    return { data: start === 'ready' ? { rootNames, unavailable: null,
      ...(hasCatalog ? { modelCatalog: {
        configDigest: `sha256:${'c'.repeat(64)}`, checkedAt: new Date().toISOString(), providers: {
          ...(options === 'claude-only' ? {} : { codex: { status: 'listed', models: [
            { id: 'codex-fast', displayName: 'Codex Fast', selectable: true, isDefault: true },
          ] } }),
          ...(options === 'codex-only' ? {} : { claude: { status: 'listed', models: [
            { id: 'claude-review', displayName: 'Claude Review', isDefault: true,
              description: 'For multi-file review', selectable: true, efforts: [{ level: 'high' }] },
          ] } }),
        },
      } } : {}) }
      : { rootNames: [], unavailable: start } }
  }
  if (url.endsWith('/coding-sessions/starts') && init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as Record<string, unknown> & { id: string }
    sessionStarts.bodies.push(body)
    if (outcome === 'busy') return { data: { id: body.id, reason: 'assistant_busy', state: 'unavailable' } }
    if (outcome === 'model-refused' && sessionStarts.bodies.length === 1) {
      return { data: { id: body.id, reason: 'model_unavailable', state: 'unavailable' } }
    }
    return { data: { channelId: CHANNEL, id: body.id, state: 'starting' } }
  }
  if (url.includes('/coding-sessions/starts/')) {
    sessionStarts.reads += 1
    const id = url.split('/').at(-1) ?? ''
    // The first read finds the run still on its way; the next finds its answer.
    if (sessionStarts.reads < 2) return { data: { channelId: CHANNEL, id, state: 'starting' } }
    if (outcome === 'folder-unreachable'
      && sessionStarts.bodies.some(body => body.id === id && body.path === 'apps/unavailable')) {
      return { data: { channelId: CHANNEL, code: 'coding_session_folder_unreachable', id, state: 'refused' } }
    }
    return { data: outcome === 'approval' ? { channelId: CHANNEL, id, state: 'waiting_approval' }
      : outcome === 'refused' ? { channelId: CHANNEL, code: 'coding_session_path_invalid', id, state: 'refused' }
      : { channelId: CHANNEL, id, sessionId: STARTED_SESSION, state: 'started' } }
  }
  if (url.endsWith('/coding-sessions/close') && init?.method === 'POST') {
    sessionStarts.closes.push(JSON.parse(String(init.body)) as Record<string, unknown>)
    return json(202, { data: { closing: true, sessionId: STARTED_SESSION } })
  }
  if (url.endsWith('/coding-sessions')) {
    return { data: { canClose: true, sessions: [{
      agent: 'codex', closing: sessionStarts.closes.length > 0, ownerAgentName: 'Personal Assistant',
      ownerKey: `sha256:${'b'.repeat(64)}`, root: 'nessie', sessionId: STARTED_SESSION, status: 'working',
      title: 'Fix the failing pricing test', updatedAt: new Date().toISOString(),
    }] } }
  }
  // The computer's own access view, as its pairing owner reads it: they manage it, so Close is theirs.
  if (url.includes('/access')) return { data: { canManage: true, executorId, operationGrants: [],
    effectiveAccess: { organizationRole: 'owner', privateAssignment: 'admin', projectRole: null },
    privateAssignments: [], sessions: [] } }
  return undefined
}
