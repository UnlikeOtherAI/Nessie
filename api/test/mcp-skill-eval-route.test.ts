import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'

import { SKILL_EVAL_ARM_HEADER, SKILL_EVAL_SETTING } from '../src/mcp/skill-eval.js'
import { ticketContextSkill } from '../src/mcp/skills/projects-ticket-context.js'
import { ticketContextPlacebo } from '../src/mcp/skills/projects-ticket-context-placebo.js'
import { renderSkill } from '../src/mcp/skills/render.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'

// The switch and the header of the `projects.ticket-context` evaluation arms at
// the MCP endpoint, over a real socket. The arms themselves are in
// `mcp-skill-eval.test.ts`.

const ORG = '71000000-0000-4000-8000-000000000001'
const PROJECT = '71000000-0000-4000-8000-000000000002'
const HOME = '71000000-0000-4000-8000-000000000003'
const USER = '71000000-0000-4000-8000-000000000005'
const PILOT = 'projects.ticket-context'

/** One endpoint, registered with the setting on or off. Returns null when registration refused. */
const endpoint = async (t: { after: (fn: () => Promise<void>) => void }, mode: 'local' | 'selfHosted', on: boolean) => {
  const before = process.env[SKILL_EVAL_SETTING]
  if (on) process.env[SKILL_EVAL_SETTING] = '1'
  else delete process.env[SKILL_EVAL_SETTING]
  const restore = () => {
    if (before === undefined) delete process.env[SKILL_EVAL_SETTING]
    else process.env[SKILL_EVAL_SETTING] = before
  }
  const prisma = {
    agentAccessCredential: { findUnique: async () => ({ teams: [] }) },
    team: { findMany: async () => [{ id: HOME, name: 'Home' }], findUnique: async () => null, findFirst: async () => null },
  } as unknown as PrismaClient
  const app = Fastify()
  app.addHook('preHandler', async request => {
    request.actorContext = {
      actionContext: { requestId: 'skill-eval' }, actor: { actorType: 'user', actorId: USER },
      tenant: { organizationId: ORG, projectId: PROJECT, teamId: HOME },
    }
    request.agentCredential = { id: 'credential', organizationId: ORG, userId: USER, projectId: PROJECT, teamId: HOME,
      scopes: ['boards_read'] } as never
  })
  const register = () => registerMcpEndpointRoutes(app, {
    prisma, isProjectAccessibleToActor: async () => false,
    config: { mode, api: { publicUrl: 'https://nessie.test', mcpAliasOrigins: [] } },
  } as RouteDeps)
  if (mode !== 'local' && on) {
    assert.throws(register, new RegExp(`${SKILL_EVAL_SETTING} is not allowed in ${mode} mode`))
    restore()
    return null
  }
  register()
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  t.after(async () => { await app.close(); restore() })
  const call = async (name: string, args: Record<string, unknown>, arm?: string) => {
    const response = await fetch(`${origin}/mcp`, {
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', connection: 'close',
        ...(arm ? { [SKILL_EVAL_ARM_HEADER]: arm } : {}) },
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
    })
    const text = await response.text()
    const data = text.split('\n').find(line => line.startsWith('data: '))
    return { status: response.status, text, body: data ? JSON.parse(data.slice(6)) : null }
  }
  return { call }
}

const skillOf = (answer: {
  status: number; text: string; body: { result?: { content?: { text: string }[] } } | null
}) =>
  JSON.parse(answer.body?.result?.content?.[0]?.text ?? 'null') as
    { skill?: string; code?: string; tools?: { name: string }[] } | null

test('with the switch off, the header is not read: every arm asked for gets the real skill', async t => {
  const off = await endpoint(t, 'local', false)
  for (const arm of [undefined, 'a1', 'a3', 'bogus']) {
    const answer = skillOf(await off.call('nessie_skill_get', { skill: PILOT }, arm))
    assert.equal(answer?.skill, renderSkill(ticketContextSkill, fullRegistry()), `${String(arm)}: the real skill`)
  }
})

test('with the switch on, a local endpoint serves the arm a request names, and refuses a name it does not know', async t => {
  const on = await endpoint(t, 'local', true)
  const listed = async (arm?: string) => ((await on.call('nessie_tool_section_list', {}, arm)).body?.result
    ?.content?.[0]?.text ?? '')
  const real = skillOf(await on.call('nessie_skill_get', { skill: PILOT }))
  assert.equal(real?.skill, renderSkill(ticketContextSkill, fullRegistry()), 'no arm named: the real skill')
  const hidden = skillOf(await on.call('nessie_skill_get', { skill: PILOT }, 'a1'))
  assert.equal(hidden?.code, 'MCP_SKILL_NOT_FOUND')
  assert.ok(!(await listed('a1')).includes(PILOT), 'A1 lists no workflow skill')
  assert.ok((await listed('a2')).includes(PILOT) && (await listed('a3')).includes(PILOT), 'A2 and A3 list it alike')
  const placebo = skillOf(await on.call('nessie_skill_get', { skill: PILOT }, 'a3'))
  assert.equal(placebo?.skill, renderSkill(ticketContextPlacebo, fullRegistry()))
  assert.deepEqual(placebo?.tools?.map(tool => tool.name), real?.tools?.map(tool => tool.name))
  const refused = await on.call('nessie_skill_get', { skill: PILOT }, 'bogus')
  assert.equal(refused.status, 400)
  assert.match(refused.text, /MCP_SKILL_EVAL_ARM_INVALID/)
})

test('a deployable mode cannot switch the arms on, and serves the real skill without them', async t => {
  assert.equal(await endpoint(t, 'selfHosted', true), null, 'registration refuses the setting')
  const off = await endpoint(t, 'selfHosted', false)
  const answer = skillOf(await off.call('nessie_skill_get', { skill: PILOT }, 'a3'))
  assert.equal(answer?.skill, renderSkill(ticketContextSkill, fullRegistry()))
})

/** The two sections the pilot skill renders against. */
const fullRegistry = () => [
  { id: 'projects' as const, title: 'Projects and tickets', access: 'projects' as const },
  { id: 'documents' as const, title: 'Documents', access: null },
]
