import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createLocalBrowserMembers } from './local-browser-members.js'

import { ensureAgentBrowser, resolveDurableBrowserConnection } from '../src/agent-browser.js'
import type { BrowserbaseClient } from '../src/browserbase-client.js'
import { resumeAgentBrowser } from '../src/resume.js'
import { openCloudBrowserSession, releaseCloudBrowserSession } from '../src/session-lifecycle.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('saved browsers reuse team accounts, honour locks and fence other teams and unattended personal billing', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const otherUserId = randomUUID()
  const calls: string[] = []
  const client: BrowserbaseClient = {
    createContext: async () => ({ id: `ctx-${randomUUID()}` }),
    deleteContext: async () => undefined,
    createSession: async (input) => {
      calls.push(input.contextId ?? 'ephemeral')
      return { id: randomUUID(), connectUrl: 'wss://connect.browserbase.com/test', status: 'RUNNING' }
    },
    endSession: async () => undefined,
    liveView: async () => ({ debuggerFullscreenUrl: 'https://browserbase.example.test', pages: [] }),
  }
  const deps = {
    prisma, clientFactory: () => client, resolveSecret: async () => 'test-key', encryptionSecret: 'test-auth-secret',
  }
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Browser scope test' } })
    await prisma.user.createMany({ data: [userId, otherUserId].map((id) => ({
      id, email: `${id}@example.test`, displayName: 'Browser test',
    })) })
    await createLocalBrowserMembers(prisma, [userId, otherUserId].map((id) => ({
      organizationId, userId: id, role: 'owner' as const,
    })))
    const project = await prisma.project.create({ data: { organizationId, name: 'Browser project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Work team' } })
    const otherTeam = await prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
    const channel = await prisma.channel.create({ data: {
      organizationId, projectId: project.id, teamId: team.id, label: 'Browser work', slug: randomUUID(),
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Browser work' } })
    const agent = await prisma.agent.create({ data: {
      organizationId, projectId: project.id, teamId: team.id, name: 'Browser agent',
    } })
    const teamConnection = await prisma.cloudBrowserConnection.create({ data: {
      organizationId, scope: 'team', teamId: team.id, createdByUserId: userId, apiKeyRef: 'test-team-key',
    } })
    const input = {
      organizationId, teamId: team.id, agentId: agent.id,
      agentVisibility: 'team' as const, agentOwnerUserId: userId, principalUserId: null,
    }
    assert.equal((await resolveDurableBrowserConnection(prisma, input)).id, teamConnection.id)
    assert.equal((await resolveDurableBrowserConnection(prisma, {
      ...input, agentVisibility: 'private',
    })).id, teamConnection.id, 'private visibility does not require a second account')
    await assert.rejects(resolveDurableBrowserConnection(prisma, { ...input, teamId: otherTeam.id }),
      /No active team or company/)
    await assert.rejects(resolveDurableBrowserConnection(prisma, { ...input, organizationId: randomUUID() }),
      /No active team or company/)
    await assert.rejects(resolveDurableBrowserConnection(prisma, { ...input, teamId: null }),
      /No active team or company/)

    const browser = await ensureAgentBrowser(deps, input)
    assert.equal(browser.connectionId, teamConnection.id)
    assert.equal((await ensureAgentBrowser(deps, input)).id, browser.id)
    const openInput = {
      organizationId, teamId: team.id, agentId: agent.id, threadId: thread.id, runId: null,
      requestedByUserId: null, encryptionSecret: 'test-auth-secret', originGate: {},
      agentBrowser: {
        id: browser.id, connectionId: browser.connectionId, browserbaseContextId: browser.browserbaseContextId,
        hasLogins: false, viewport: browser.viewport,
      },
    }
    const unattended = await openCloudBrowserSession(deps, openInput)
    assert.deepEqual(calls, [browser.browserbaseContextId])
    await releaseCloudBrowserSession(deps, {
      sessionId: unattended.sessionId, releasedBy: 'test', skipCapture: true,
    })
    const beforeDenied = calls.length
    await assert.rejects(
      openCloudBrowserSession(deps, { ...openInput, teamId: otherTeam.id }), /unavailable for this work/,
    )
    assert.equal(calls.length, beforeDenied, 'denial occurs before calling the provider')
    const resumed = await resumeAgentBrowser(deps, { ...input, userId, threadId: thread.id })
    assert.equal(calls.at(-1), browser.browserbaseContextId)
    await releaseCloudBrowserSession(deps, {
      sessionId: resumed.sessionId, releasedBy: 'test', skipCapture: true,
    })

    const personal = await prisma.cloudBrowserConnection.create({ data: {
      organizationId, scope: 'user', userId, createdByUserId: userId, apiKeyRef: 'test-personal-key',
    } })
    assert.equal((await resolveDurableBrowserConnection(prisma, input)).id, teamConnection.id,
      'a shared agent cannot store its context on a personal account')
    const privateInput = { ...input, agentVisibility: 'private' as const }
    assert.equal((await resolveDurableBrowserConnection(prisma, privateInput)).id, personal.id)
    assert.equal((await resolveDurableBrowserConnection(prisma, {
      ...privateInput, agentOwnerUserId: otherUserId,
    })).id, teamConnection.id, 'another person cannot select the personal account')

    const setting = await prisma.scopedSetting.create({ data: {
      organizationId, teamId: team.id, scope: 'team', key: 'browser.connection', value: 'inherit', locked: true, updatedByUserId: userId,
    } })
    assert.equal((await resolveDurableBrowserConnection(prisma, privateInput)).id, teamConnection.id)
    await prisma.scopedSetting.delete({ where: { id: setting.id } })
    const organizationConnection = await prisma.cloudBrowserConnection.create({ data: {
      organizationId, scope: 'organization', createdByUserId: userId, apiKeyRef: 'test-org-key',
    } })
    await prisma.scopedSetting.create({ data: {
      organizationId, scope: 'organization', key: 'browser.connection', value: 'inherit', locked: true, updatedByUserId: userId,
    } })
    assert.equal((await resolveDurableBrowserConnection(prisma, privateInput)).id, organizationConnection.id)
    await prisma.cloudBrowserConnection.update({ where: { id: organizationConnection.id }, data: { status: 'disabled' } })
    await assert.rejects(resolveDurableBrowserConnection(prisma, privateInput), /No active Browserbase/,
      'a disabled locked account cannot silently bill a lower scope')
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } })
    await prisma.$disconnect()
  }
})
