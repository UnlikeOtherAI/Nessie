import assert from 'node:assert/strict'
import test from 'node:test'

import { withTeamAuthority } from '@nessie/runtime'
import type { MeResponse } from '@nessie/schemas'

import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { startOriginalLocalApplication } from './team-isolation-local-app-fixture.js'
import { exerciseOriginalTeamPicker } from './team-isolation-local-app-browser.mjs'
import { exerciseOriginalTeamTools } from './team-isolation-local-app-tools.js'

type Session = { token: string; me: MeResponse; cookie: string; slot: string }

test('complete local app isolates two teams for the same organization owner', { timeout: 240_000 }, async (t) => {
  const f = await startOriginalLocalApplication()
  t.after(() => f.stop())
  t.diagnostic(`Owned actual API/embedded-worker evaluation: ${f.output}`)
  const api = async (path: string, session?: Session, method = 'GET', body?: unknown) => {
    const response = await fetch(`${f.apiUrl}${path}`, { method,
      headers: { origin: f.adminUrl, ...(session ? { authorization: `Bearer ${session.token}`,
        cookie: session.cookie, 'x-nessie-account-slot': session.slot } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const document = await response.json() as { data?: unknown; error?: { code?: string } }
    return { status: response.status, data: document.data, error: document.error }
  }
  const login = async (teamId: string, slot: string): Promise<Session> => {
    const response = await fetch(`${f.apiUrl}/api/auth/session`, { method: 'POST',
      headers: { origin: f.adminUrl, 'x-nessie-account-slot': slot, 'content-type': 'application/json' },
      body: JSON.stringify({ providerId: f.provider.providerId, code: f.code(teamId),
        codeVerifier: 'fixture-original-code-verifier', redirectUri: f.env.UOA_REDIRECT_URL, locale: 'en-GB' }),
    })
    const document = await response.json() as { data?: { token: string; me: MeResponse }; error?: { code?: string } }
    assert.equal(response.status, 200, `Actual SSO sign-in refused: ${document.error?.code ?? response.status}`)
    assert.ok(document.data)
    const cookie = response.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie)
    return { ...document.data, cookie, slot }
  }
  const a = await login(f.teams[0]!, '00000000000000a1')
  const b = await login(f.teams[1]!, '00000000000000b1')
  assert.equal(a.me.user.id, b.me.user.id)
  assert.equal(a.me.context.organizationId, b.me.context.organizationId)
  assert.notEqual(a.me.context.teamId, b.me.context.teamId)
  const sessions = [a, b]
  const admission = createSessionTeamAdmission(f.authSecret, f.deps)
  await exerciseOriginalTeamTools({ prisma: f.prisma,
    admit: async (index) => (await admission(sessions[index]!.token)).authority,
    api: (index, path) => api(path, sessions[index]!),
    teamIds: sessions.map((session) => session.me.context.teamId!),
  })
  const projects: { id: string; name: string; teamId: string }[] = []
  const channels: { id: string; label: string; teamId: string }[] = []
  for (const [index, session] of [a, b].entries()) {
    const name = `Isolation project ${index === 0 ? 'A' : 'B'}`
    const result = await api('/api/projects', session, 'POST', { name, teamId: session.me.context.teamId })
    assert.equal(result.status, 201, `Actual project create refused: ${result.error?.code ?? result.status}`)
    const project = result.data as { id: string; name: string; teamId: string }
    assert.equal(project.name, name)
    projects.push(project)
    const room = await api('/api/channels', session, 'POST', {
      scope: 'standalone', label: `isolation-${index === 0 ? 'a' : 'b'}`, visibility: 'public',
    })
    assert.equal(room.status, 201, `Actual channel create refused: ${room.error?.code ?? room.status}`)
    channels.push(room.data as typeof channels[number])
  }
  for (const [index, session] of [a, b].entries()) {
    const sibling = 1 - index
    for (const [path, own, canary] of [['/api/projects', projects[index]!.name, projects[sibling]!.name],
      ['/api/channels', channels[index]!.label, channels[sibling]!.label]]) {
      const result = await api(path!, session)
      assert.equal(result.status, 200)
      assert.ok(JSON.stringify(result.data).includes(own!), 'An owning-Team read must retain its own content.')
      assert.equal(JSON.stringify(result.data).includes(canary!), false)
    }
    assert.equal((await api(`/api/projects/${projects[sibling]!.id}`, session)).status, 404)
    assert.ok([403, 404].includes((await api(`/api/projects/${projects[sibling]!.id}`, session,
      'PATCH', { name: 'Forbidden cross-team write' })).status))
    assert.equal((await api(`/api/channels/${channels[sibling]!.id}`, session)).status, 404)
    const admit = createSessionTeamAdmission(f.authSecret, f.deps)
    await withTeamAuthority((await admit(session.token)).authority, async () => {
      assert.equal(await f.prisma.project.findUnique({ where: { id: projects[sibling]!.id } }), null)
      assert.equal(await f.prisma.channel.findUnique({ where: { id: channels[sibling]!.id } }), null)
      assert.equal((await f.prisma.project.updateMany({ where: { id: projects[sibling]!.id },
        data: { name: 'Forbidden native cross-team write' } })).count, 0)
    })
  }
  const assistants = await Promise.all([a, b].map((session) => api('/api/personal-assistant', session)))
  assert.ok(assistants.every((result) => result.status === 200))
  const homes = assistants.map((result) => result.data as {
    agent: { id: string }; channel: { id: string; teamId: string }
  })
  assert.notEqual(homes[0]!.channel.id, homes[1]!.channel.id)
  assert.notEqual(homes[0]!.agent.id, homes[1]!.agent.id)
  assert.equal((await api(`/api/agents/${homes[0]!.agent.id}/conversations`, b)).status, 404)
  const histories: { threadId: string; title: string; messageId: string }[] = []
  for (const [index, session] of sessions.entries()) {
    const title = `Private assistant history ${index === 0 ? 'A' : 'B'}`
    const response = await api(`/api/agents/${homes[index]!.agent.id}/conversations`, session, 'POST', {
      channelId: homes[index]!.channel.id, title, message: `${title}: owning-team content`,
    })
    assert.equal(response.status, 201, `Actual assistant history write refused: ${response.error?.code}`)
    const created = response.data as { conversation: { id: string; title: string }; message: { id: string } }
    assert.equal(created.conversation.title, title)
    assert.ok(created.message.id)
    histories.push({ threadId: created.conversation.id, title, messageId: created.message.id })
  }
  for (const [index, session] of sessions.entries()) {
    const own = histories[index]!, sibling = histories[1 - index]!
    const history = await api(`/api/agents/${homes[index]!.agent.id}/conversations`, session)
    assert.equal(history.status, 200)
    assert.ok(JSON.stringify(history.data).includes(own.title))
    assert.equal(JSON.stringify(history.data).includes(sibling.title), false)
    assert.equal((await api(`/api/threads/${sibling.threadId}/conversation`, session)).status, 404)
    assert.equal((await api(`/api/threads/${sibling.threadId}/messages`, session)).status, 404)
    await withTeamAuthority((await admission(session.token)).authority, async () => {
      assert.ok(await f.prisma.message.findUnique({ where: { id: own.messageId } }))
      assert.equal(await f.prisma.message.findUnique({ where: { id: sibling.messageId } }), null)
    })
  }
  await exerciseOriginalTeamPicker({ output: f.output, adminUrl: f.adminUrl,
    session: a, projectA: projects[0]!.name, projectB: projects[1]!.name,
    historyA: histories[0]!.title, historyB: histories[1]!.title })
  // Browser Team switching retires its actual original A generation.
  assert.equal((await api('/api/projects', a)).status, 401)
  assert.equal((await api('/api/projects', b)).status, 200)
  t.diagnostic(`Actual API/embedded worker, owner A/B HTTP/RLS and rendered picker evidence: ${f.output}`)
})
