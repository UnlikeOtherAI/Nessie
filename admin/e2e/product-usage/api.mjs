const id = '10000000-0000-4000-8000-000000000001'
const stamp = '2026-10-24T12:00:00.000Z'
export const installApi = async (context) => {
  const state = { failOperation: false, unexpected: [], writes: [] }
  await context.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    const respond = data => route.fulfill({ json: { data } })
    const refuse = (status = 503) => route.fulfill({ status, json: { error: { code: 'UNAVAILABLE', message: 'Synthetic failure' } } })
    if (path === '/api/v1/identity/statuses' || path === '/api/v1/messaging/channels' || path === '/api/v1/tasks/projects') return respond([])
    if (path === '/api/auth/providers') return respond([{ providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAuthenticator' }])
    if (path === '/api/v1/billing-platform/billing/capability') return refuse(403)
    if (path === `/api/v1/identity/users/${id}/avatar`) return route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="48" fill="#232646"/><text x="48" y="59" text-anchor="middle" fill="white" font-size="30" font-family="sans-serif">AE</text></svg>' })
    if (path === '/api/v1/messaging/push/web/config') return respond({ enabled: false, publicKey: null, registeredEndpoints: [] })
    if (path === '/api/v1/identity/organizations/current') return respond({ id, name: 'Example organisation', administration: { status: 'forbidden' } })
    if (path === '/api/v1/identity/teams') return respond([{ id, name: 'Example team', projectId: id, callProvider: 'jitsi',
      memberCount: 1, externallyManaged: true, createdAt: stamp,
      callProviderAvailability: { google_meet: false, jitsi: false, microsoft_teams: false } }])
    if (path === '/api/v1/comms/voice/telephone/profile') return respond({ phone: null, canVerify: false })
    if (path === '/api/v1/comms/voice/telephone/calls') return respond({ calls: [], nextCursor: null })
    if (path === '/api/v1/comms/email-signature') return respond({ template: { bodyMarkdown: '', design: null, applyToAll: true, updatedAt: null }, fields: [], canManage: false, coverage: { addresses: 0, signing: 0 } })
    if (path.startsWith('/api/v1/comms/email-signature/values/')) return respond({ userId: id, values: {} })
    if (path === '/api/auth/me') return respond({ user: { id, displayName: 'Alex Example', email: 'alex@example.test', preferences: {}, roleIds: [], superAdmin: false },
      context: { organizationId: id, teamId: id }, auth: { providerType: 'uoa', providerId: 'uoa' }, session: { sessionId: id } })
    if (method === 'POST' && (path.endsWith('/messages') || path === '/api/v1/tasks' || path.endsWith('/pages'))) {
      state.writes.push(path)
      if (state.failOperation) return refuse()
      if (path.endsWith('/messages')) return respond({ message: { id, threadId: id, content: 'PRIVATE MESSAGE', createdAt: stamp, rootMessageId: null }, pendingAgentInvites: [] })
      return respond({ id, spaceId: id, title: 'PRIVATE ENTITY', createdAt: stamp })
    }
    // A read invalidated by successful creation is independent of its outcome.
    if (path.startsWith('/api/v1/knowledge/directory/')) return refuse(404)
    state.unexpected.push(`${method} ${path}`)
    return refuse(404)
  })
  return state
}
