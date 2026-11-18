// What the family Home journey (run.mjs) puts in a fresh local family before it
// looks: a child and another grown-up who sign in for real, two hired helpers,
// the child's chats with Digit and with their own Nessie, a parent's chat with
// Basil, a house rule for the child, and the two lists' items. Everything is
// written through the API a person's screens use, except the chats' past
// messages, which are rows (as the Parents journey writes them) so the replies
// exist without a model.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { API_URL } from '../navigation/lib/config.mjs'
import { publishHelperSkills } from '../family-helpers/publish-helper-skills.mjs'

export const DOMAIN = 'family-home-journey.test'

export const call = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body), method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  })
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) : null }
}

/** A local account with a password, in the family, signed in for real and switched to the family team. */
export const person = async (prisma, scope, displayName) => {
  const password = randomBytes(24).toString('hex')
  const salt = randomBytes(16).toString('hex')
  const user = await prisma.user.create({ data: {
    displayName, email: `${displayName.split(' ')[0].toLowerCase()}-${randomUUID()}@${DOMAIN}`,
    passwordHash: `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`,
  } })
  await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, role: 'member', userId: user.id } })
  await prisma.teamMember.create({ data: { role: 'member', teamId: scope.teamId, userId: user.id } })
  if (scope.projectId) await prisma.projectMember.create({ data: { projectId: scope.projectId, role: 'member', userId: user.id } })
  const session = await fetch(`${API_URL}/api/auth/session`, { body: JSON.stringify({ email: user.email, password }),
    headers: { 'content-type': 'application/json' }, method: 'POST' })
  assert.equal(session.ok, true, `${displayName} signs in: ${session.status}`)
  const switched = await call('/api/auth/switch-context', { body: scope, method: 'POST', token: (await session.json()).data.token })
  assert.equal(switched.status, 200, `${displayName} enters the family: ${switched.status}`)
  return { id: user.id, name: displayName, token: switched.json.data.token }
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000)

/**
 * A person's own Nessie: their assistant, its conversation and thread. Locally
 * the bootstrap makes all three and then answers 503 for the portrait (no
 * image model here), so the state is read back rather than taken from it.
 */
export const assistantOf = async (token) => {
  await call('/api/personal-assistant/bootstrap', { method: 'POST', token })
  const state = (await call('/api/personal-assistant', { token })).json?.data
  assert.ok(state?.agent && state.channel && state.thread, `the assistant is set up: ${JSON.stringify(state).slice(0, 200)}`)
  return state
}

/** Past messages in a conversation's thread, oldest first. */
const say = (prisma, threadId, lines) => Promise.all(lines.map(([from, content, minutes]) =>
  prisma.message.create({ data: {
  threadId, content, createdAt: minutesAgo(minutes),
  role: from.agentId ? 'assistant' : 'user', userId: from.userId ?? null, agentId: from.agentId ?? null,
} })))

/** The family's two lists, found as the screens find them: To do is the default board, Shopping the other one. */
export const familyLists = async (token) => {
  const channels = (await call('/api/channels', { token })).json.data
  // The family chat as `findTeamMainChat` finds it: the oldest public room that belongs to no other surface.
  const main = channels
    .filter((channel) => channel.type === 'standard' && channel.visibility === 'public' && !channel.systemChannelType
      && !channel.dashboardId && !channel.archivedAt)
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))[0]
  const boards = (await call(`/api/projects/${main.projectId}/boards`, { token })).json.data
  const list = Array.isArray(boards) ? boards : boards.boards
  return {
    familyChatId: main.id,
    projectId: main.projectId,
    shopping: list.find((board) => !board.isDefault && /shopping/i.test(board.name))
      ?? list.find((board) => !board.isDefault),
    toDo: list.find((board) => board.isDefault),
  }
}

export const seedFamily = async ({ family, prisma }) => {
  const scope = { organizationId: family.me.context.organizationId, projectId: family.me.context.projectId ?? undefined,
    teamId: family.teamId }
  const asParent = (path, init) => call(path, { ...init, token: family.token })
  const tom = await person(prisma, scope, 'Tom Carter')
  const jo = await person(prisma, scope, 'Jo Carter')
  assert.equal((await asParent(`/api/people/${tom.id}/supervision`, { body: { supervised: true, ageBand: '10-12' }, method: 'PUT' })).status, 200)
  // The chats seeded below stand for chats held since Tom joined: date his mark three hours back,
  // since nothing said before it is readable (docs/standards/member-supervision.md).
  await prisma.$executeRaw`UPDATE scoped_settings
    SET value = jsonb_set(value, ARRAY[${scope.teamId}::text, 'since'],
      to_jsonb(${new Date(Date.now() - 3 * 3_600_000).toISOString()}::text))
    WHERE organization_id = ${scope.organizationId}::uuid AND user_id = ${tom.id}::uuid AND key = 'member.supervision'`

  await publishHelperSkills()
  const helpers = {}
  for (const key of ['basil', 'digit']) {
    const hired = await asParent(`/api/recruits/${key}/hire`, { body: {}, method: 'POST' })
    helpers[key] = hired.json?.data?.agentId
    assert.ok(helpers[key], `${key} is hired: ${hired.status} ${JSON.stringify(hired.json)}`)
  }
  assert.equal((await asParent(`/api/people/${tom.id}/allowed-agents`, { body: { agentIds: [helpers.digit] }, method: 'PUT' })).status, 200)
  const rule = await asParent(`/api/people/${tom.id}/guidance`, { body: { text: 'Give hints, not answers.' }, method: 'POST' })
  assert.ok(rule.status < 300, `the house rule is saved: ${rule.status}`)

  // Tom's own chat with Digit: a one-to-one conversation, as the server keys one.
  const digitRoom = await prisma.channel.create({ data: { label: 'digit', type: 'dm', visibility: 'private',
    dmKey: [scope.organizationId, scope.teamId, tom.id, 'agent', helpers.digit].join(':'),
    organizationId: scope.organizationId, projectId: scope.projectId ?? null, teamId: scope.teamId } })
  await prisma.channelMember.create({ data: { channelId: digitRoom.id, userId: tom.id } })
  await prisma.agentBinding.create({ data: {
    agentId: helpers.digit, channelId: digitRoom.id, createdAt: minutesAgo(120),
  } })
  const digitThread = await prisma.thread.create({ data: { channelId: digitRoom.id, title: 'Fractions homework' } })
  await say(prisma, digitThread.id, [
    [{ userId: tom.id }, 'What is 3/4 + 1/8?', 60],
    [{ agentId: helpers.digit }, 'What has to be true about the bottom numbers before you add them?', 59],
  ])
  // Tom's chat with his own Nessie, newer.
  const tomNessie = await assistantOf(tom.token)
  await say(prisma, tomNessie.thread.id, [
    [{ userId: tom.id }, 'Can you help me plan my week?', 20],
    [{ agentId: tomNessie.agent.id }, 'Of course. What is on for Tuesday?', 19],
  ])

  // The parent's own Nessie, as a person who has used the app has one, with a greeting from earlier.
  const parentNessie = await assistantOf(family.token)
  await say(prisma, parentNessie.thread.id, [[{ agentId: parentNessie.agent.id }, 'Good afternoon! How can I help?', 50]])
  // The parent's chat with Basil, with Basil's reply from this morning.
  const basil = await asParent('/api/channels/conversations', { body: { agentIds: [helpers.basil] }, method: 'POST' })
  assert.ok(basil.status < 300, JSON.stringify(basil.json))
  await say(prisma, basil.json.data.defaultThreadId, [
    [{ userId: family.me.user.id }, 'Can you sort the weekly shop?', 40],
    [{ agentId: helpers.basil }, 'I added milk, eggs and bananas to the shopping list.\nThe shop arrives on Thursday.', 30],
  ])

  // The lists: six things to buy (Home shows five), and three to-dos, one of them Tom's.
  const lists = await familyLists(family.token)
  for (const title of ['Milk', 'Eggs', 'Bananas', 'Apples', 'Bread', 'Butter']) {
    const made = await asParent('/api/tasks', { body: { title, projectId: lists.projectId, boardId: lists.shopping.id }, method: 'POST' })
    assert.ok(made.status < 300, `${title}: ${made.status}`)
  }
  const today = new Date()
  const at = (days, hours = 0, minutes = 0) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hours, minutes)
  for (const [title, extra] of [
    ['Sign Tom\'s trip form', { assigneeUserId: family.me.user.id, dueDate: at(-1).toISOString() }],
    ['Empty the dishwasher', { dueDate: at(0, 17, 30).toISOString() }],
    ['Pack football kit', { assigneeUserId: tom.id }],
  ]) {
    const made = await asParent('/api/tasks', { body: { title, projectId: lists.projectId, boardId: lists.toDo.id, ...extra }, method: 'POST' })
    assert.ok(made.status < 300, `${title}: ${JSON.stringify(made.json)}`)
  }
  // Tom chose violet: Lists draws him in it.
  assert.equal((await call('/api/settings/scoped/person.colour', { body: { scope: 'user', value: 'violet', locked: false },
    method: 'PUT', token: tom.token })).status, 200)
  return { basilChannelId: basil.json.data.id, digitRoomId: digitRoom.id, digitThreadId: digitThread.id, helpers, jo,
    lists, parentNessie, scope, tom, tomNessie }
}

export const cleanup = async (prisma, organizationId) => {
  const users = await prisma.user.findMany({ where: { email: { endsWith: `@${DOMAIN}` } }, select: { id: true } })
  const ids = users.map((user) => user.id)
  await prisma.channel.deleteMany({ where: { organizationId, type: 'dm', members: { some: { userId: { in: ids } } } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId, userId: { in: ids } } })
  await prisma.user.deleteMany({ where: { id: { in: ids } } })
}
