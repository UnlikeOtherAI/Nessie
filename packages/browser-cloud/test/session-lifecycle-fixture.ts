import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createLocalBrowserMembers } from './local-browser-members.js'
import type { BrowserbaseClient } from '../src/browserbase-client.js'
import { openCloudBrowserSession, type CloudBrowserDeps, type OpenSessionInput } from '../src/session-lifecycle.js'

/**
 * The claims here all cost money or correctness if they are wrong: a second
 * concurrent session on one context makes websites force logouts, a session
 * nobody releases bills until its own timeout, and a personal connection used
 * by an unattended run spends an individual's allowance on a schedule they
 * never asked for. Stubs cannot check any of them — the guarantees live in
 * partial unique indexes and an advisory lock.
 */
export const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

export const AUTH_SECRET = 'test-auth-secret'
export const EMPTY_GATE = { authenticatedOrigins: [], touchedAuthenticated: false, currentUrl: null }

/** The capability arguments, for the tests that are about something else. */
export const openSession = (
  deps: CloudBrowserDeps,
  input: Omit<OpenSessionInput, 'encryptionSecret' | 'originGate'>,
) =>
  openCloudBrowserSession(deps, {
    ...input,
    encryptionSecret: AUTH_SECRET,
    originGate: EMPTY_GATE,
  })

type Seed = {
  organizationId: string
  userId: string
  otherUserId: string
  agentId: string
  threadId: string
  runId: string
  cleanup: () => Promise<void>
}

export const seedTeam = async (prisma: PrismaClient, label: string): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({
    data: { name: `${label} ${suffix}` },
  })
  const user = await prisma.user.create({
    data: { displayName: 'Owner', email: `owner-${suffix}@example.com` },
  })
  const otherUser = await prisma.user.create({
    data: { displayName: 'Colleague', email: `other-${suffix}@example.com` },
  })
  await createLocalBrowserMembers(prisma, [
    { organizationId: organization.id, userId: user.id, role: 'owner' },
    { organizationId: organization.id, userId: otherUser.id, role: 'member' },
  ])
  const project = await prisma.project.create({
    data: { name: `p-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `t-${suffix}`, projectId: project.id },
  })
  const channel = await prisma.channel.create({
    data: {
      label: `c-${suffix}`,
      // A standard channel is required to carry a slug.
      slug: `c-${suffix.slice(0, 8)}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({
    data: { channelId: channel.id, title: 'general' },
  })
  const agent = await prisma.agent.create({
    data: {
      name: `agent-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const run = await prisma.run.create({
    data: { agentId: agent.id, threadId: thread.id },
  })

  return {
    organizationId: organization.id,
    userId: user.id,
    otherUserId: otherUser.id,
    agentId: agent.id,
    threadId: thread.id,
    runId: run.id,
    // Scoped to this suite's own seed: a global cleanup would delete rows a
    // concurrently running suite is about to assert on.
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [user.id, otherUser.id] } } })
    },
  }
}

const fakeClient = (calls: string[]): BrowserbaseClient => ({
  createSession: async () => {
    const id = `bb-${randomUUID()}`
    calls.push(`create:${id}`)
    return { id, connectUrl: 'wss://connect.browserbase.com/x', status: 'RUNNING' }
  },
  endSession: async (sessionId) => {
    calls.push(`end:${sessionId}`)
  },
  liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
})

export const depsFor = (prisma: PrismaClient, calls: string[]): CloudBrowserDeps => ({
  prisma,
  resolveSecret: async () => 'bb-api-key',
  clientFactory: () => fakeClient(calls),
})
