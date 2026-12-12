import { createReadCacheFixtures, ids as baseIds } from '../read-cache/fixtures.mjs'

const ids = { ...baseIds, owner: '11111111-1111-4111-8111-000000000301', member: '11111111-1111-4111-8111-000000000302' }
export { ids }
const timestamp = '2026-09-29T09:00:00.000Z'
const level = (displayName) => ({
  displayName, effort: 'medium', estimate: null, model: displayName, provider: 'fixture',
  providerDisplayName: 'Fixture', tier: 'medium',
})
const account = (id, kind, service, serviceName, label, scope, owner) => ({
  id, kind, service, serviceName, label, detail: null, scope, owner, purpose: kind === 'browser' ? 'browsers' : 'mail',
  status: { word: 'connected', sentence: 'Connected.', remedy: 'none' }, capabilities: [], actions: [], integration: null,
  agents: { rule: kind === 'browser' ? 'browser_grant' : 'listed', count: kind === 'browser' ? null : 1, canManage: true },
  connectedAt: timestamp, lastActiveAt: null,
})
/** One account the whole organisation shares and one the working team owns, for the one list. */
const companyBrowser = account('browser:organisation', 'browser', 'browserbase', 'Cloud browser',
  'The company’s cloud browser account', 'organisation', { kind: 'organisation' })
const sharedMailbox = account('mailbox:11111111-1111-4111-8111-000000000310', 'mailbox', 'imap', 'Email',
  'support@example.test', 'team', { kind: 'team', teamId: ids.team, name: 'Team' })

/** The real application, with only HTTP controlled; role identity remains truthful. */
export const administrationFixture = (role, { source = 'local', rejectTransfer = false } = {}) => {
  let liveRole = role
  let memberRole = 'member'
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
    if (path === '/api/v1/identity/organizations/current') return json({
      id: ids.org, name: 'Parity organisation', nameManagedExternally: source === 'provider',
      logoAttachmentId: null, theme: null, administration: { status: manager ? 'allowed' : 'forbidden' },
    })
    const subject = (userId) => `subject-${userId}`
    const person = (userId, name, orgRole) => source === 'provider'
      ? { userId, uoaSub: subject(userId), displayName: name, email: `${name.replaceAll(' ', '').toLowerCase()}@example.test`, orgRole, status: 'ACTIVE', teams: [] }
      : { userId, displayName: name, email: `${name.replaceAll(' ', '').toLowerCase()}@example.test`, orgRole, status: 'ACTIVE', teams: [] }
    if (path === '/api/v1/identity/people') return route.fulfill({ json: {
      data: { source, items: [person(ids.user, 'Reader', liveRole), person(ids.owner, 'Olivia Owner', 'owner'), person(ids.member, 'Mia Member', memberRole)],
        permissions: source === 'provider'
          ? { addMember: manager, changeMemberRole: manager, removeMember: manager,
              deactivateMember: manager, reactivateMember: manager,
              viewMemberEmail: manager, transferOwnership: liveRole === 'owner', orgRoleOptions: ['admin', 'member', 'viewer'] }
          : { addMember: manager, addToTeam: false, changeRole: manager, changeActivation: manager, transferOwnership: liveRole === 'owner' } },
      meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 3 },
    } })
    // People › Pending invitations: the organisation's for whoever administers it, the team's otherwise.
    if (method === 'GET' && (path === '/api/v1/identity/organization/member-invitations' || path === '/api/v1/identity/team/invitations')) {
      return route.fulfill({ json: {
        data: { items: [{ inviteId: 'invite-1', email: 'invited@example.test', status: 'pending', team: { id: ids.team, name: 'Team' } }],
          permissions: { addMember: manager, viewPendingInvitations: true } },
        meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 1 },
      } })
    }
    if (path.includes('/api/v1/identity/organization/members/') && path.endsWith('/teams')) return json({ items: [], permissions: { changeTeamAccess: manager } })
    if (path === '/api/v1/identity/organization/ownership-transfer') {
      if (liveRole !== 'owner' || rejectTransfer) return route.fulfill({ status: 403, json: { error: { code: 'OWNER_REQUIRED', message: 'Only the current owner can hand over ownership.' } } })
      writes.push({ method, path, body: request.postDataJSON() }); liveRole = 'admin'
      memberRole = 'owner'
      return json({ transferred: true })
    }
    if (path === '/api/v1/workflows/settings/scoped') return json({ settings: [] })
    if (path === '/api/v1/comms/mailbox-connections') return json({ connections: [] })
    if (path === '/api/v1/inference/residency') {
      if (!manager) return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Owner or admin access required' } } })
      const team = new URL(request.url()).searchParams.get('scope') === 'team'
      const everyone = Object.fromEntries(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map((tier) => [tier, 'everyone']))
      return json({
        scope: team ? 'team' : 'organization', teamId: team ? ids.team : null,
        organisation: { value: 'global', chosen: false, required: false, levelAccess: everyone },
        team: team ? {
          value: null, effective: 'global', source: 'organisation_default', levelAccess: {}, effectiveLevelAccess: everyone,
        } : null,
        ladders: { eu: [level('Claude Opus 5.5')], us: [level('GPT-6.1 Terra')], global: [level('Claude Haiku 5.5')] },
        surchargePercent: { global: 0, us: 10, eu: 10 },
        referenceCredits: null,
        impact: { teamsElsewhere: 0, teamsStricterLevels: 0, teamsWithOwnPlace: 0, agentsOnLevel: {} },
        teamAgentsOnLevel: team ? {} : null,
        canEdit: { organisation: true, team: true },
      })
    }
    // What the working team's people are offered: anybody in the team may read it.
    if (path === '/api/v1/inference/tiers') {
      return json({
        residency: 'global', residencySource: 'organisation_default', surchargePercent: 0,
        tiers: [{ ...level('Claude Haiku 5.5'), access: 'everyone', selectable: true }], referenceCredits: null,
      })
    }
    if (path === '/api/v1/identity/accounts') {
      if (!manager) return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Owner or admin access required' } } })
      const scope = new URL(request.url()).searchParams.get('scope')
      return json({ accounts: scope === 'organisation' ? [companyBrowser] : scope === `team:${ids.team}` ? [sharedMailbox] : [] })
    }
    if (path === '/api/v1/workflows/secrets') {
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
    if (path.startsWith('/api/v1/workflows/secrets/') && path.endsWith('/revoke')) {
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
            options.json.data.user.roleIds = [liveRole]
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
