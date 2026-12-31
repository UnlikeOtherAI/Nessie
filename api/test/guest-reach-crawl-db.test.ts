import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { subscribe } from 'node:diagnostics_channel'
import test, { after } from 'node:test'
import type { FastifyInstance } from 'fastify'

import { guestMayUseRoute } from '../src/lib/guest-api-access.js'
import { createServerContext } from '../src/lib/server-context.js'
import { sectionForApiRoute } from '../src/lib/team-section-hook.js'
import { buildApp } from '../src/server.js'
import { issueRefreshToken } from '../src/services/refresh-token-issuance.js'
import { guestTeam, type GuestTeam } from './guest-team-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

type Route = { method: string; url: string; publicRoute: boolean }
type Half = GuestTeam['inside']
const routes: Route[] = []
// Every route the real server registers, as it registers them.
subscribe('fastify.initialization', (message) => {
  const { fastify } = message as { fastify: FastifyInstance }
  fastify.addHook('onRoute', ({ method, url, config }) => {
    for (const one of [method].flat()) routes.push({ method: one, url, publicRoute: config?.public === true })
  })
})
// A booted server holds timers and a LISTEN client; the process ends with the tests, not with them.
after(() => { setTimeout(() => process.exit(), 10_000).unref() })

/** Sections a guest has, next to what `guestMayUseRoute` opens outside every section. */
const guestSections = new Set(['projects', 'search'])
/** Signs a local developer in as the owner, whoever asks, so what it answers is the owner's. */
const developerSignIn = '/api/auth/dev-login'
/**
 * The team's people. A team here keeps its own list and can have no guests;
 * a team with guests reads it from UnlikeOtherAI, narrowed to the people a
 * guest works with (`guestRosterSubjects`, guest-roster-db.test.ts).
 */
const localPeople = new Set(['/api/v1/identity/users', '/api/v1/identity/users/:userId/directory',
  '/api/v1/tasks/assignees'])
/** Channels home carries that same list, so everything else it answers is looked at without it. */
const readable = (url: string, body: string): string => {
  if (url !== '/api/v1/messaging/channels/home') return body
  const answer = JSON.parse(body) as { data?: { users?: unknown } }
  if (answer.data) delete answer.data.users
  return JSON.stringify(answer)
}
const openToGuest = ({ method, url }: Route) => {
  if (url === developerSignIn || localPeople.has(url)) return false
  const section = sectionForApiRoute(url, method)
  return section ? guestSections.has(section) : guestMayUseRoute(url, method)
}

/** A route's address with real ids in it, so a detail route answers about a real thing. */
const address = (url: string, team: GuestTeam, half: Half): string => {
  const parts = url.split('/')
  return parts.map((part, index) => {
    if (!part.startsWith(':')) return part === '*' ? 'x' : part
    const named = part.slice(1).replace(/Id$/, '').toLowerCase()
    const subject = named === 'id' || named === '' ? (parts[index - 1] ?? '').replace(/s$/, '') : named
    if (/project/.test(subject)) return half.projectId
    if (/channel|^dm$/.test(subject)) return half.channelId
    if (/thread|conversation/.test(subject)) return half.threadId
    if (/message/.test(subject)) return half.messageId
    if (/task|ticket/.test(subject)) return half.taskId
    if (/agent/.test(subject)) return half.agentId
    if (/space/.test(subject)) return half.spaceId
    if (/page|document/.test(subject)) return half.pageId
    if (/version/.test(subject)) return half.versionId
    if (/board/.test(subject)) return half.boardId
    if (/iteration/.test(subject)) return half.iterationId
    if (/attachment|file/.test(subject)) return half.attachmentId
    if (/team/.test(subject)) return team.teamId
    if (/org/.test(subject)) return team.organizationId
    if (/user|member|subject|person/.test(subject)) return half === team.outside ? team.colleague : team.owner
    return randomUUID()
  }).join('/')
}

const queries = (half: Half, team: GuestTeam): string[] => ['', 'q=canary', 'query=canary', 'search=canary',
  `projectId=${half.projectId}`, `channelId=${half.channelId}`, `threadId=${half.threadId}`, `taskId=${half.taskId}`,
  `agentId=${half.agentId}`, `teamId=${team.teamId}`, `spaceId=${half.spaceId}`, `pageId=${half.pageId}`,
  `q=canary&projectId=${half.projectId}`, `query=canary&channelId=${half.channelId}`]

/**
 * A guest has the three sections and, in them, only their project
 * (docs/standards/project-guests.md). Rather than trusting a list of reads,
 * this starts the real API, walks every route a guest may open, with the ids
 * of their own project and with the ids of everything else, and looks for the
 * one word that is written on all the team keeps from them. A colleague makes
 * the same walk: if their answers did not carry the word, the walk would
 * be proving nothing.
 */
dbTest('no route a guest can open answers with anything from outside their projects', async t => {
  const team = await guestTeam(t)
  const context = createServerContext()
  // Thousands of requests from one address in a minute is the point here.
  context.rateLimiter.check = async (bucket, rule) =>
    ({ bucket, count: 0, limit: rule.max, limited: false, retryAfterSeconds: 0 })
  const { app } = await buildApp({ serverContext: context })
  t.after(async () => { await app.close() })
  await app.ready()
  app.log.level = 'fatal'
  const signIn = async (userId: string, role: string) => {
    const person = { organizationId: team.organizationId, projectId: team.inside.projectId, teamId: team.teamId, userId,
      providerId: 'local', providerType: context.DEFAULT_LOCAL_PROVIDER_TYPE }
    const { sessionId, token } = await context.buildSessionForUser({ ...person, roles: [role] })
    await issueRefreshToken(team.prisma, { ...person, sessionId, ttlSeconds: 3600 })
    return token
  }

  const ask = async (token: string, method: string, url: string, payload?: object) => {
    let stuck: NodeJS.Timeout | undefined
    // A stream never ends; what it sent so far is covered by the delivery tests.
    const waiting = new Promise<null>((resolve) => { stuck = setTimeout(() => resolve(null), 4_000) })
    const answer = app.inject({ method: method as 'GET', url, headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}) }).catch(() => null)
    const response = await Promise.race([answer, waiting])
    clearTimeout(stuck)
    return response
  }
  const reads = [...new Map(routes.filter(({ method, url }) => method === 'GET' && url.startsWith('/api'))
    .map((route) => [route.url, route])).values()]
  assert.ok(reads.length > 300, `the server registered ${reads.length} reads`)

  const walk = async (token: string) => {
    const secret = new Map<string, string>()
    const shared = new Set<string>()
    const streams = new Set<string>()
    for (const route of reads.filter(openToGuest)) {
      for (const half of [team.inside, team.outside]) {
        for (const query of queries(half, team)) {
          if (secret.has(route.url) || streams.has(route.url)) break
          const url = address(route.url, team, half) + (query ? `?${query}` : '')
          const response = await ask(token, 'GET', url)
          if (!response) {
            streams.add(route.url)
            break
          }
          // A file's name travels in a header.
          const answer = `${JSON.stringify(response.headers)} ${readable(route.url, response.body)}`
          if (answer.includes(team.shared)) shared.add(route.url)
          const at = answer.indexOf(team.secret)
          if (at < 0) continue
          secret.set(route.url, `${url} → ${response.statusCode} …${answer.slice(Math.max(0, at - 700), at + 40)}`)
        }
      }
    }
    return { secret, shared, streams }
  }

  const colleagueToken = await signIn(team.colleague, 'member')
  const guestToken = await signIn(team.guest, 'member')
  for (const token of [colleagueToken, guestToken]) {
    assert.equal((await ask(token, 'GET', '/api/v1/tasks/projects'))?.statusCode, 200, 'the walk is signed in')
  }
  // The guest goes first. What a colleague does in the guest's own project is
  // news there under that colleague's name, and opening things is doing some.
  const guest = await walk(guestToken)
  const colleague = await walk(colleagueToken)
  t.diagnostic(`${reads.filter(openToGuest).length} open reads; a colleague met the team's word on `
    + `${colleague.secret.size}; a guest met their project's on ${guest.shared.size}; `
    + `streams skipped: ${[...guest.streams].join(', ') || 'none'}`)
  assert.deepEqual(Object.fromEntries(guest.secret), {})
  assert.ok(colleague.secret.size >= 15, `the walk must be able to meet the word, met it on ${colleague.secret.size}`)
  assert.ok(guest.shared.size >= 15, `a guest should meet their own project, met it on ${guest.shared.size}`)

  // The sections a guest does not have refuse outright.
  for (const { url, publicRoute } of reads) {
    const section = sectionForApiRoute(url, 'GET')
    if (publicRoute || !section || guestSections.has(section)) continue
    const response = await ask(guestToken, 'GET', address(url, team, team.outside))
    // A provider's sign-in callback answers the browser, with a page or the way back, instead of refusing.
    const refused = url.endsWith('/callback') ? [200, 302, 401, 403, 404] : [401, 403, 404]
    assert.ok(response && refused.includes(response.statusCode), `${url} answered ${response?.statusCode}`)
    assert.ok(!`${JSON.stringify(response.headers)} ${response.body}`.includes(team.secret), url)
  }

  // And nothing outside can be removed or changed by somebody holding its id.
  const keep = async () => JSON.stringify(await Promise.all([
    team.prisma.project.findMany({ where: { id: { in: [team.outside.projectId, team.anchorId] } } }),
    team.prisma.channel.findMany({ where: { id: { in: [team.outside.channelId, team.general.channelId,
      team.direct.channelId, team.closedRoom.channelId] } }, include: { members: { orderBy: { userId: 'asc' } } } }),
    team.prisma.message.findMany({ where: { threadId: { in: [team.outside.threadId, team.closedRoom.threadId] } } }),
    team.prisma.task.findMany({ where: { id: { in: [team.outside.taskId, team.teamTaskId] } } }),
    team.prisma.board.findMany({ where: { id: team.outside.boardId }, include: { columns: true } }),
    team.prisma.iteration.findMany({ where: { id: team.outside.iterationId } }),
    team.prisma.knowledgeSpace.findMany({ where: { id: { in: [team.outside.spaceId, team.closedDocs.spaceId] } } }),
    team.prisma.knowledgePage.findMany({ where: { id: { in: [team.outside.pageId, team.closedDocs.pageId] } } }),
    team.prisma.agent.findMany({ where: { id: team.outside.agentId } }),
    team.prisma.attachment.findMany({ where: { filename: { contains: team.secret } }, orderBy: { id: 'asc' } })
      .then((files) => files.map((file) => ({ ...file, sizeBytes: String(file.sizeBytes) }))),
    team.prisma.projectMember.findMany({ where: { projectId: team.outside.projectId }, orderBy: { userId: 'asc' } }),
  ]))
  const before = await keep()
  const changes = routes.filter((route) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(route.method)
    && route.url.includes(':') && openToGuest(route) && !route.url.startsWith('/api/auth'))
  assert.ok(changes.length > 100, `the server registered ${changes.length} changes`)
  for (const { method, url } of changes) {
    for (const payload of method === 'DELETE' ? [undefined] : [{}, { name: 'taken', title: 'taken', label: 'taken',
      content: 'taken', archived: true, userId: team.guest, projectId: team.inside.projectId }]) {
      await ask(guestToken, method, address(url, team, team.outside), payload)
    }
  }
  assert.equal(await keep(), before)
})
