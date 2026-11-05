import { createPersonFixture } from '../crm-person/fixtures.mjs'

const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
export const createWatchFixture = () => {
  const base = createPersonFixture()
  let watch = null
  let failure = null
  let readFailure = false
  let agentsAvailable = true
  const metadata = {}
  const writes = []
  const agentId = 'caaacaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  return { ...base, writes, agentId, current: () => watch, setAgentsAvailable: value => { agentsAvailable = value },
    driftMetadata: kind => { metadata[`${kind}Version`] = `native-${kind}-2` },
    setFailure: value => { failure = value }, setReadFailure: value => { readFailure = value },
    changeElsewhere: () => { watch = { ...watch, revision: watch.revision + 1, level: 'structure' } },
    setHealth: health => { watch = { ...watch, health } },
    async respond(route, request) {
      const path = new URL(request.url()).pathname
      if (path.endsWith('/watch/targets')) return json(route, { agentIds: agentsAvailable ? [agentId] : [] })
      if (path.endsWith('/watch')) {
        if ((request.method() === 'GET' && readFailure) || (request.method() === 'PUT' && failure))
          return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({
            error: { code: failure ?? 'UNAVAILABLE', message: 'Please retry.' } }) })
        if (request.method() === 'PUT') {
          const body = request.postDataJSON()
          writes.push(body)
          for (const kind of ['authority', 'schema']) {
            if (metadata[`${kind}Version`] && body[`${kind}Version`] !== metadata[`${kind}Version`])
              return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({
                error: { code: kind === 'authority' ? 'CRM_AUTHORITY_CHANGED' : 'CRM_SCHEMA_CHANGED',
                  message: 'Record metadata changed.' } }) })
          }
          if (body.expectedRevision !== (watch?.revision ?? null)) return route.fulfill({ status: 409,
            contentType: 'application/json', body: JSON.stringify({ error: { code: 'CRM_WATCH_CHANGED',
              message: 'Settings changed.' } }) })
          watch = { id: 'baaabaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', revision: (watch?.revision ?? 0) + 1,
            enabled: body.enabled, level: body.level, criteria: body.criteria, target: body.target,
            agentId: body.agentId, health: 'ok', checkedAt: null, matchedAt: null }
        }
        return json(route, { watch })
      }
      if (path === '/api/agents') return json(route, agentsAvailable ? [{ id: agentId, name: 'Account watcher',
        organizationId: base.ids.organization, teamId: base.ids.team, agentKind: 'shared', visibility: 'team',
        role: 'Watch CRM updates', status: 'idle', lastActivityAt: '2026-11-04T12:00:00Z', todosEnabled: false,
        createdAt: '2026-11-04T12:00:00Z', updatedAt: '2026-11-04T12:00:00Z', channelIds: [],
        systemManaged: false }] : [])
      if (request.method() === 'GET' && (path.startsWith('/api/comms/crm-records/')
        || path.endsWith('/catalog'))) return base.respond({ fulfill: options => {
        const body = JSON.parse(options.body)
        if (body.data?.schema) Object.assign(body.data.schema, metadata)
        else if (body.data?.objectId || path.endsWith('/catalog')) Object.assign(body.data, metadata)
        return route.fulfill({ ...options, body: JSON.stringify(body) })
      } }, request)
      return base.respond(route, request)
    },
  }
}
