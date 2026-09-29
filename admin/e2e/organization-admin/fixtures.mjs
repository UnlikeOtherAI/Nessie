import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

export { ids }
const timestamp = '2026-09-29T09:00:00.000Z'

/** The real application, with only HTTP controlled; role identity remains truthful. */
export const administrationFixture = (role) => {
  const base = createReadCacheFixtures({ navigationStyle: 'classic' })
  const manager = role === 'owner' || role === 'admin'
  const writes = []
  const reads = []
  const keys = []
  const respond = async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    reads.push(path)
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/organizations/current') return json({
      id: ids.org, name: 'Parity organisation', nameManagedExternally: false,
      logoAttachmentId: null, theme: null, administration: { status: manager ? 'allowed' : 'forbidden' },
    })
    if (path === '/api/settings/scoped') return json({ settings: [] })
    if (path === '/api/mailbox-connections') return json({ connections: [] })
    if (path === '/api/inference/model-tiers/settings') return json({
      scope: 'team', teamId: ids.team, own: { value: null, locked: false },
      resolved: { value: null, setAtScope: null, lockedAtScope: null },
      choices: [], catalogueError: null,
    })
    if (path === '/api/secrets') {
      if (method === 'GET') return json(keys)
      if (!manager) return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Owner or admin access required' } } })
      const body = request.postDataJSON()
      writes.push({ method, path, body })
      const key = {
        id: `11111111-1111-4111-8111-${String(300 + keys.length).padStart(12, '0')}`,
        reference: `sec_parity_${keys.length}`, organizationId: ids.org,
        name: body.name, scopeType: body.scopeType, scopeId: body.scopeId,
        locked: body.locked ?? false, status: 'active', createdByUserId: ids.user,
        createdAt: timestamp, updatedAt: timestamp, expiresAt: null, lastUsedAt: null,
        rotatedAt: null, revokedAt: null,
      }
      keys.push(key)
      return json(key)
    }
    if (path.startsWith('/api/secrets/') && path.endsWith('/revoke')) {
      writes.push({ method, path })
      const key = keys.find((row) => path.includes(row.id))
      key.status = 'revoked'
      key.revokedAt = timestamp
      return json(key)
    }
    // Keep the existing app fixture's shell/API topology and change only the live role.
    return base.respond(new Proxy(route, {
      get(target, property) {
        if (property === 'fulfill') return (options) => {
          if (path === '/api/auth/me' && options.json?.data?.user) {
            options.json.data.user.roleIds = [role]
          }
          return target.fulfill(options)
        }
        const value = target[property]
        return typeof value === 'function' ? value.bind(target) : value
      },
    }))
  }
  return { respond, writes, reads }
}
