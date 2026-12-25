// Who is in the family and what each may do: the account, the people, a child's settings and
// what a parent may read of a child's chats, invitations, personal settings, connected
// calendars, and the plan.
import { randomUUID } from 'node:crypto'
import { ago, now, stamp } from './households.mjs'
import { Answer, Refusal, bytes, found, isParent, made, on, paged, parentsOnly } from './routing.mjs'

const SECTIONS = ['channels', 'tasks', 'knowledge', 'comms', 'agents', 'settings']

/** `GET /api/auth/me`, and the `me` of every grant. `home` is null for a person with no family yet. */
export function account(world, key, home) {
  const person = home?.people[key] ?? world.homes.find((row) => row.people[key])?.people[key] ?? world.loose[key]
  const kept = world.preferences[key] ?? {}
  return {
    user: {
      id: person.id, email: person.email, displayName: person.displayName, roleIds: [home ? person.role : 'member'],
      superAdmin: false, safeguardingReviewer: false,
      preferences: { language: kept.language ?? null, supervisorAlertKinds: kept.supervisorAlertKinds ?? null },
    },
    session: { sessionId: randomUUID(), issuedAt: stamp(now()), expiresAt: stamp(new Date(Date.now() + 86_400_000)) },
    context: {
      allowedSections: SECTIONS, organizationId: home?.org ?? world.outside.org, projectId: home?.project ?? null,
      teamId: home?.team ?? world.outside.team, teamInterface: home ? 'family' : 'standard',
      supervised: home ? person.supervised : false, ageBand: home ? person.ageBand : null, channelId: null,
      bootstrapMode: false,
    },
    auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: true },
    memberships: [], features: { automaticMembership: false, tables: true }, detectedCountry: null,
    // The provider's own ids for a family are not Nessie's: `avatarTeamId` is Nessie's.
    uoaTeams: world.homes.filter((row) => row.people[key]).map((row) => ({
      organizationId: row.external.org, teamId: row.external.team, avatarTeamId: row.team, label: row.name,
      interface: 'family', active: row === home, role: row.people[key].role,
    })),
  }
}

const member = (ctx) => found(Object.values(ctx.home.people).find((row) => row.id === ctx.params.user), 'USER_NOT_FOUND')
/** A child's settings are a parent's to read and change. */
function child(ctx) {
  parentsOnly(ctx)
  return member(ctx)
}

on('GET /api/auth/me', (ctx) => account(ctx.world, ctx.key, ctx.home))
on('PATCH /api/auth/me/preferences', (ctx) => {
  ctx.world.preferences[ctx.key] = { ...ctx.world.preferences[ctx.key], ...ctx.body }
  return account(ctx.world, ctx.key, ctx.home)
})
on('PUT /api/auth/me/avatar/uoa', (ctx) => {
  if (!ctx.file) throw new Refusal(400, 'VALIDATION_ERROR')
  ctx.home.avatars[ctx.asker.id] = ctx.file.bytes
  return { updated: true }
})
on('GET /api/v1/identity/users/:user/avatar', (ctx) => {
  const picture = ctx.home.avatars[ctx.params.user]
  if (!picture) throw new Refusal(404, 'AVATAR_NOT_FOUND')
  return bytes(picture, 'image/png')
})

// What the shared app asks about any team: this one has no theme of its own.
on('GET /api/v1/identity/themes', () => ({
  themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'nessie',
  canManageOrganization: false, canManageTeam: false,
}))
on('GET /api/v1/identity/organizations/current', ({ home }) => ({ id: home.org, name: home.name, theme: null }))

on('GET /api/v1/identity/users', ({ home }) => Object.values(home.people).map((row) => ({
  id: row.id, email: row.email, displayName: row.displayName, role: row.role, deactivatedAt: null,
  channelIds: home.rooms.filter((room) => room.members.has(row.key)).map((room) => room.id), activeStatus: null,
  createdAt: '2026-11-02T09:00:00.000Z', updatedAt: '2026-11-02T09:00:00.000Z',
})))

on('GET /api/v1/identity/people', ({ home }) => {
  const items = Object.values(home.people).map((row) => ({
    displayName: row.displayName, email: row.email, orgRole: row.role, status: 'ACTIVE', teamRole: row.role,
    teams: [{ id: home.team, name: home.name, role: row.role }], userId: row.id, uoaSub: row.uoaSub,
  }))
  const permissions = { addMember: true, addToTeam: true, changeActivation: true, changeRole: true, transferOwnership: false, manageSections: true }
  return paged({ items, permissions, source: 'uoa', team: { id: home.team, name: home.name } }, { total: items.length })
})

function leave(home, person) {
  if (person.role === 'owner') throw new Refusal(409, 'LAST_OWNER')
  delete home.people[person.key]
  for (const room of home.rooms) room.members.delete(person.key)
}
on('DELETE /api/v1/identity/team/members/:sub', (ctx) => {
  parentsOnly(ctx)
  leave(ctx.home, found(Object.values(ctx.home.people).find((row) => row.uoaSub === ctx.params.sub)))
  return { removed: true }
})
on('POST /api/v1/identity/users/:user/deactivate', (ctx) => {
  parentsOnly(ctx)
  leave(ctx.home, member(ctx))
  return { deactivated: true }
})

// A child's mark, hours, helpers and rules.
const mark = (row) => ({ userId: row.id, supervised: row.supervised, ageBand: row.ageBand })
on('GET /api/v1/identity/people/:user/supervision', (ctx) => mark(child(ctx)))
on('PUT /api/v1/identity/people/:user/supervision', (ctx) => {
  const row = child(ctx)
  if (isParent(row)) return { ...mark(row), refusal: 'supervisor' }
  Object.assign(row, { supervised: ctx.body.supervised === true, ageBand: ctx.body.supervised ? ctx.body.ageBand ?? null : null })
  return mark(row)
})

on('GET /api/v1/identity/me/agent-hours', ({ home, asker }) => ({ hours: home.hours[asker.id] ?? null, open: true, reopens: null }))
on('GET /api/v1/identity/people/:user/agent-hours', (ctx) => ({ userId: child(ctx).id, hours: ctx.home.hours[ctx.params.user] ?? null }))
on('PUT /api/v1/identity/people/:user/agent-hours', (ctx) => {
  ctx.home.hours[child(ctx).id] = ctx.body.hours ?? null
  return { userId: ctx.params.user, hours: ctx.body.hours ?? null }
})

const allowed = (home, row) => ({ userId: row.id, supervised: row.supervised, agentIds: home.allowed[row.id] ?? [] })
on('GET /api/v1/identity/people/:user/allowed-agents', (ctx) => allowed(ctx.home, child(ctx)))
on('PUT /api/v1/identity/people/:user/allowed-agents', (ctx) => {
  const row = child(ctx)
  ctx.home.allowed[row.id] = ctx.body.agentIds
  return allowed(ctx.home, row)
})

function rule(ctx, lines) {
  return found(lines.find((line) => line.id === ctx.params.line))
}
function write(ctx, line) {
  const text = String(ctx.body.text ?? '').trim()
  if (!text) throw new Refusal(400, 'VALIDATION_ERROR')
  return Object.assign(line, { text, agentId: ctx.body.agentId ?? null, updatedAt: stamp(now()), updatedByUserId: ctx.asker.id })
}
function remove(lines, line) {
  lines.splice(lines.indexOf(line), 1)
  return { id: line.id }
}
const own = (ctx) => (ctx.home.rules[child(ctx).id] ??= [])
on('GET /api/v1/identity/people/:user/guidance', (ctx) => ({ userId: ctx.params.user, lines: own(ctx) }))
on('POST /api/v1/identity/people/:user/guidance', (ctx) => {
  const line = write(ctx, { id: randomUUID() })
  own(ctx).push(line)
  return made(line)
})
on('PATCH /api/v1/identity/people/:user/guidance/:line', (ctx) => write(ctx, rule(ctx, own(ctx))))
on('DELETE /api/v1/identity/people/:user/guidance/:line', (ctx) => remove(own(ctx), rule(ctx, own(ctx))))
// The rules for every child in the family.
on('GET /api/v1/identity/supervision/guidance', (ctx) => {
  parentsOnly(ctx)
  return { lines: ctx.home.rulesForAll }
})
on('POST /api/v1/identity/supervision/guidance', (ctx) => {
  parentsOnly(ctx)
  const line = write(ctx, { id: randomUUID() })
  ctx.home.rulesForAll.push(line)
  return made(line)
})
on('PATCH /api/v1/identity/supervision/guidance/:line', (ctx) => {
  parentsOnly(ctx)
  return write(ctx, rule(ctx, ctx.home.rulesForAll))
})
on('DELETE /api/v1/identity/supervision/guidance/:line', (ctx) => {
  parentsOnly(ctx)
  return remove(ctx.home.rulesForAll, rule(ctx, ctx.home.rulesForAll))
})

// What a parent may read of a child's chats with helpers. Reading one is what checks it.
function readable(ctx) {
  return ctx.home.childChats[child(ctx).id] ?? []
}
on('GET /api/v1/identity/people/:user/supervision/conversations', (ctx) => ({
  items: readable(ctx).map(({ room, title, unchecked }) => ({
    threadId: room.defaultThreadId, channelId: room.id, title, roomLabel: room.label, kind: 'agent',
    agents: ctx.home.helpers.filter((helper) => room.helpers.has(helper.id))
      .map((helper) => ({ id: helper.id, name: helper.name, personalAssistant: false })),
    readableFrom: ago(60 * 24 * 30), lastMessageAt: room.lastMessageAt, unchecked,
  })),
  truncated: false,
}))
const PAGE = 4
on('GET /api/v1/identity/people/:user/supervision/conversations/:thread/messages', (ctx) => {
  found(readable(ctx).find((row) => row.room.defaultThreadId === ctx.params.thread))
  const all = ctx.home.messages[ctx.params.thread]
  const before = ctx.query.get('before')
  const end = before ? all.findIndex((row) => row.id === before) : all.length
  const start = Math.max(0, end - PAGE)
  return paged(all.slice(start, end), { hasMore: start > 0, nextCursor: start > 0 ? all[start].id : null })
})
on('GET /api/v1/identity/people/:user/supervision/memories', (ctx) => ({
  items: ctx.home.memories[child(ctx).id] ?? [], truncated: false, memoryService: 'available',
}))

// Invitations nobody has taken up yet.
const invitation = (ctx) => found(ctx.home.invitations.find((row) => row.inviteId === ctx.params.invite), 'INVITE_NOT_FOUND')
on('GET /api/v1/identity/team/invitations', (ctx) => {
  parentsOnly(ctx)
  return { items: ctx.home.invitations }
})
on('POST /api/v1/identity/team/invitations', (ctx) => {
  parentsOnly(ctx)
  const email = String(ctx.body.email ?? '')
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Refusal(400, 'VALIDATION_ERROR')
  const row = {
    inviteId: randomUUID(), email, name: ctx.body.name ?? null, teamRole: ctx.body.teamRole ?? 'member', status: 'pending',
    supervision: ctx.body.supervision ?? null, createdAt: stamp(now()), resent: 0,
  }
  ctx.home.invitations.push(row)
  return made(row)
})
on('POST /api/v1/identity/team/invitations/:invite/resend', (ctx) => {
  parentsOnly(ctx)
  const row = invitation(ctx)
  row.resent += 1
  return row
})
on('POST /api/v1/identity/team/invitations/:invite/revoke', (ctx) => {
  parentsOnly(ctx)
  return Object.assign(invitation(ctx), { status: 'revoked' })
})

// A person's own settings.
function setting(home, user, key) {
  const value = home.settings[user]?.[key] ?? null
  return { key, value, setAtScope: value === null ? null : 'user', lockedAtScope: null, canEdit: true, lockedHere: false }
}
on('GET /api/v1/workflows/settings/scoped', ({ home, asker, query }) => ({
  settings: (query.get('keys') ?? '').split(',').filter(Boolean).map((key) => setting(home, asker.id, key)),
}))
on('PUT /api/v1/workflows/settings/scoped/:key', ({ home, asker, params, body }) => {
  if (body.scope !== 'user') throw new Refusal(403, 'FORBIDDEN')
  ;(home.settings[asker.id] ??= {})[params.key] = body.value ?? null
  return { settings: [setting(home, asker.id, params.key)] }
})

// Connected calendars. The provider's own consent page is the one web step, as sign-in is.
on('GET /api/v1/comms/providers', () => ({
  providers: [{ provider: 'slack', available: false }, { provider: 'google', available: true }, { provider: 'microsoft', available: true }],
  slackPosting: false,
}))
on('GET /api/v1/comms/connections', ({ home, asker }) => ({ connections: home.connections[asker.id] ?? [] }))
on('POST /api/v1/comms/connections/:provider/start', (ctx) => {
  if (!/^[0-9a-f]{64}$/.test(ctx.body?.nativeReturn?.state ?? '')) throw new Refusal(400, 'VALIDATION_ERROR')
  return { authorizeUrl: `https://accounts.example/consent?provider=${ctx.params.provider}` }
})
on('DELETE /api/v1/comms/connections/:connection', ({ home, asker, params }) => {
  home.connections[asker.id] = (home.connections[asker.id] ?? []).filter((row) => row.id !== params.connection)
  return { disconnected: true }
})

on('POST /api/v1/messaging/devices', (ctx) => {
  const row = { id: randomUUID(), platform: ctx.body.platform, ownershipProof: 'p'.repeat(43), userId: ctx.asker.id }
  ctx.home.devices.push(row)
  return made(row)
})

// The plan, for the parent who looks after payments.
const money = (pence) => ({ amount_minor: pence, currency: 'GBP', display: `£${(pence / 100).toFixed(2)}` })
on('GET /api/v1/billing-platform/billing/capability', (ctx) => ({ canManageBilling: ctx.asker.role === 'owner' }))
on('GET /api/v1/billing-platform/billing/overview', (ctx) => {
  if (ctx.asker.role !== 'owner') throw new Refusal(403, 'FORBIDDEN')
  return {
    sections: {
      accrued_bill: {
        status: 'ok', message: null,
        data: {
          totals: [{ currency: 'GBP', total_due: money(900) }],
          lines: [
            { id: 'seats', label: 'Family plan, 4 people', amount: money(0) },
            { id: 'helpers', label: 'Helpers', amount: money(900) },
          ],
        },
      },
      credits: { status: 'ok', message: null, data: { spendable_balance: money(1250) } },
    },
  }
})
on('GET /api/v1/tasks/assignees', ({ home }) => Object.values(home.people).map((row) => ({
  id: row.id, displayName: row.displayName, colour: home.settings[row.id]?.['person.colour'] ?? null,
})))

// The parents' own project, which is who may open the Safe.
on('GET /api/v1/tasks/projects', ({ home, asker }) => {
  const row = (id, name, visibility, createdAt) => ({
    archivedAt: null, id, name, avatarEmoji: null, avatarAttachmentId: null, abbreviation: name.slice(0, 2).toUpperCase(),
    sharedTeams: [], description: null, organizationId: home.org, teamId: home.team, visibility,
    membershipManagedBySso: false, viewerCanWrite: true, memberCount: 1, teamCount: 1, channelCount: 1, createdAt,
  })
  const projects = [row(home.project, home.name, 'public', '2026-11-02T09:00:00.000Z')]
  const safe = home.safeProject
  if (safe && (isParent(asker) || safe.members.has(asker.id))) projects.push(row(safe.id, safe.name, 'protected', safe.createdAt))
  return projects
})
function keepers(ctx) {
  parentsOnly(ctx)
  if (ctx.home.safeProject?.id !== ctx.params.project) throw new Refusal(404, 'NOT_FOUND')
  return ctx.home.safeProject.members
}
on('GET /api/v1/tasks/projects/:project/members', (ctx) => [...keepers(ctx)].map((userId) => ({ userId, role: 'member' })))
on('POST /api/v1/tasks/projects/:project/members', (ctx) => {
  keepers(ctx).add(ctx.body.userId)
  return made({ userId: ctx.body.userId, role: 'member' })
})
on('DELETE /api/v1/tasks/projects/:project/members/:user', (ctx) => {
  keepers(ctx).delete(ctx.params.user)
  return new Answer({ status: 204 })
})
