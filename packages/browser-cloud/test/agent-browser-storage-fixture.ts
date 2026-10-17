import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { BrowserbaseClient } from '../src/browserbase-client.js'
import { openCloudBrowserSession } from '../src/session-lifecycle.js'
import type { CloudBrowserDeps, OpenSessionInput } from '../src/session-lifecycle.js'

/**
 * The durable-browser rules are all storage-level or money-level: which
 * account may hold a browser, that a team's agents share its one team session
 * and another team's never reach it, that one store cannot be open twice at
 * once, and that a reset stops pointing at a context before anything deletes
 * it. None survives a stub.
 */
export const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * These tests are about who may hold a browser, not about re-attaching to one,
 * so the capability arguments are supplied once here rather than at every open.
 */
export const openSession = (
  deps: CloudBrowserDeps,
  input: Omit<OpenSessionInput, 'encryptionSecret' | 'originGate'>,
) =>
  openCloudBrowserSession(deps, {
    ...input,
    encryptionSecret: 'test-auth-secret',
    originGate: { authenticatedOrigins: [], touchedAuthenticated: false, currentUrl: null },
  })

type Seed = {
  organizationId: string
  ownerUserId: string
  otherUserId: string
  projectId: string
  teamId: string
  teamAgentId: string
  /** A second ordinary agent of the same team. */
  secondTeamAgentId: string
  /** Another team of the same organisation, with an agent of its own. */
  otherTeamId: string
  otherTeamAgentId: string
  privateAgentId: string
  threadId: string
  runId: string
  secondRunId: string
  cleanup: () => Promise<void>
}

export const seed = async (prisma: PrismaClient, label: string): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `${label} ${suffix}` } })
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `owner-${suffix}@example.com` },
  })
  const other = await prisma.user.create({
    data: { displayName: 'Other', email: `other-${suffix}@example.com` },
  })
  await prisma.organizationPrincipal.createMany({
    data: [
      { organizationId: organization.id, userId: owner.id },
      { organizationId: organization.id, userId: other.id },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, userId: owner.id, role: 'owner' },
      { organizationId: organization.id, userId: other.id, role: 'member' },
    ],
  })
  const project = await prisma.project.create({
    data: { name: `p-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `c-${suffix}`,
      slug: `c-${suffix.slice(0, 8)}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  const teamAgent = await prisma.agent.create({
    data: {
      name: `ws-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const secondTeamAgent = await prisma.agent.create({
    data: {
      name: `ws2-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const otherProject = await prisma.project.create({
    data: { name: `p2-${suffix}`, organizationId: organization.id },
  })
  const otherTeam = await prisma.team.create({ data: { name: `t2-${suffix}`, projectId: otherProject.id } })
  const otherTeamAgent = await prisma.agent.create({
    data: {
      name: `ot-${suffix}`,
      organizationId: organization.id,
      projectId: otherProject.id,
      teamId: otherTeam.id,
    },
  })
  const privateAgent = await prisma.agent.create({
    data: {
      name: `pr-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      visibility: 'private',
      ownerUserId: owner.id,
    },
  })
  const run = await prisma.run.create({
    data: { agentId: teamAgent.id, threadId: thread.id },
  })
  const secondRun = await prisma.run.create({
    data: { agentId: teamAgent.id, threadId: thread.id },
  })

  return {
    organizationId: organization.id,
    ownerUserId: owner.id,
    otherUserId: other.id,
    projectId: project.id,
    teamId: team.id,
    teamAgentId: teamAgent.id,
    secondTeamAgentId: secondTeamAgent.id,
    otherTeamId: otherTeam.id,
    otherTeamAgentId: otherTeamAgent.id,
    privateAgentId: privateAgent.id,
    threadId: thread.id,
    runId: run.id,
    secondRunId: secondRun.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } })
    },
  }
}

export const fakeClient = (calls: string[]): BrowserbaseClient => ({
  createSession: async (input) => {
    const id = `bb-${randomUUID()}`
    calls.push(`session:${id}:${input.contextId ?? 'none'}:${input.persistContext ?? false}`)
    return { id, connectUrl: 'wss://connect.browserbase.com/x', status: 'RUNNING' }
  },
  endSession: async (id) => { calls.push(`end:${id}`) },
  liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
  createContext: async () => {
    const id = `ctx-${randomUUID()}`
    calls.push(`context:create:${id}`)
    return { id }
  },
  deleteContext: async (id) => { calls.push(`context:delete:${id}`) },
})

export const depsFor = (prisma: PrismaClient, calls: string[]): CloudBrowserDeps => ({
  prisma,
  resolveSecret: async () => 'bb-api-key',
  clientFactory: () => fakeClient(calls),
})

export const connect = (
  prisma: PrismaClient,
  input: { organizationId: string; scope: 'organization' | 'user'; userId?: string },
) => prisma.cloudBrowserConnection.create({
  data: {
    organizationId: input.organizationId,
    scope: input.scope,
    userId: input.userId ?? null,
    projectId: input.scope === 'user' ? 'personal' : 'company',
    apiKeyRef: `secret_browserbase_${input.scope}`,
    createdByUserId: input.userId ?? input.organizationId,
  },
})
