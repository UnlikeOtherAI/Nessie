// Installed-app fixture only. Reconnect a Studio Mac with one named administrator.
// A refused read and a partial save must neither demote them nor repeat the team grant.
export function createPairingFixture(id, ownerUserId) {
  const pairingId = id(70)
  const executorId = id(60)
  const admin = { userId: id(71), name: 'Robin King', role: 'admin' }
  const candidate = { userId: id(72), name: 'Marek Novák' }
  const people = [admin]
  const availablePeople = [admin, candidate].map(({ userId, name }) => ({ userId, name }))
  let claimed = false
  let refuseRead = true
  let everyone = false
  let refusePerson = true
  const delay = Number(process.env.ADMIN_NATIVE_PAIRING_RECOVERY_MS) || 0
  let refusePreview = delay > 0
  let refuseClaim = delay > 0
  const respond = async next => {
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
    return next()
  }
  return (request, result, reject, context) => {
    const { pathname, searchParams } = new URL(request.url())
    const method = request.method()
    const base = '/api/executor-pairing/'
    if (method === 'GET' && pathname === base + 'options') return result({
      organization: { id: context.organizationId }, teams: [{ id: context.teamId }],
    })
    if (method === 'POST' && pathname === base + 'preview') return respond(() => {
      if (refusePreview) {
        refusePreview = false
        return reject(503, 'UNAVAILABLE', 'Preview refused.')
      }
      return result({
        pairingId, machineName: 'Studio Mac', fingerprint: 'fixture', platformFacts: { platform: { os: 'macos' } },
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      })
    })
    if (method === 'POST' && pathname === base + 'claim') return respond(() => {
      const body = request.postDataJSON()
      if (claimed || body.teamId !== context.teamId || body.scope?.kind !== 'private') {
        return reject(403, 'FORBIDDEN', 'Expected one private claim for the selected team.')
      }
      if (refuseClaim) {
        refuseClaim = false
        return reject(503, 'UNAVAILABLE', 'Claim refused.')
      }
      claimed = true
      return result({ executorId: id(73), pairingId, status: 'confirmed' })
    })
    if (method === 'GET' && pathname === base + pairingId + '/outcome') {
      return result({ status: 'reused', retainedExecutorId: executorId })
    }
    if (pathname === '/api/v1/identity/users' && method === 'GET' && claimed) {
      return result(availablePeople.map(({ userId, name }) => ({ id: userId, displayName: name })))
    }
    if (pathname !== '/api/v1/executors/' + executorId + '/sharing') return
    if (method === 'GET' && searchParams.get('teamId') === context.teamId) {
      if (claimed && refuseRead) {
        refuseRead = false
        return reject(403, 'FORBIDDEN', 'Sharing read refused.')
      }
      return result({ executorId, ownerUserId, teamId: context.teamId, people, everyone, availablePeople,
        projects: [], availableProjects: [] })
    }
    if (method === 'PUT' && claimed && request.postDataJSON().teamId === context.teamId) {
      const { change } = request.postDataJSON()
      if (change.kind === 'team' && change.enabled && !everyone) {
        everyone = true
        return result({ updated: true })
      }
      if (change.kind === 'person' && change.userId === candidate.userId && change.role === 'use'
        && everyone && people.length === 1) {
        if (refusePerson) {
          refusePerson = false
          return reject(403, 'FORBIDDEN', 'Retry this person only.')
        }
        people.push({ ...candidate, role: 'use' })
        return result({ updated: true })
      }
    }
    return reject(400, 'BAD_REQUEST', 'Unexpected access change.')
  }
}
