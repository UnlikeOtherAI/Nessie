import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  createNativeKnowledgeProvider,
  createSpreadsheetService,
  type SpreadsheetServiceDeps,
} from '@nessie/knowledge'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
export const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

export const tool = (name: string) => {
  const found = nessieMcpTools().find((candidate) => candidate.name === name)
  assert.ok(found, `${name} is not registered`)
  return found
}

export type Seed = {
  organizationId: string
  projectId: string
  spaceId: string
  teamId: string
  userId: string
  credentialId: string
  service: SpreadsheetServiceDeps
  prisma: PrismaClient
}

export const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `mcp-sheet ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const user = await prisma.user.create({
    data: { displayName: 'Mira', email: `mcp-sheet-${randomUUID()}@example.test` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: org.id, role: 'owner', userId: user.id },
  })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: user.id,
      name: 'Models',
      organizationId: org.id,
      projectId: project.id,
      visibility: 'organization',
    },
  })
  const provider = createNativeKnowledgeProvider(prisma, {})
  // Deliberately no `publish` and no `enqueueCompaction`: the MCP endpoint's
  // own wiring hands in the process transport, and neither is what this suite
  // is about.
  const service = createSpreadsheetService({
    prisma,
    fileService: {} as never,
    createPage: (input) => provider.createPage(input),
    addFileVersion: (input) => provider.addFileVersion(input),
  })
  return {
    organizationId: org.id,
    projectId: project.id,
    spaceId: space.id,
    teamId: team.id,
    userId: user.id,
    credentialId: randomUUID(),
    service,
    prisma,
  }
}

export const contextFor = (s: Seed, overrides: Partial<McpToolContext> = {}): McpToolContext => ({
  actorContext: AuthorizedActionContextSchema.parse({
    actionContext: { requestId: randomUUID(), agentCredentialId: s.credentialId },
    actor: { actorId: s.userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId },
  }),
  encryptionKeyRing: { activeVersion: 'test', keys: { test: 'mcp-spreadsheet-root' } },
  checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
  getTask: async () => null,
  isProjectAccessibleToActor: async () => true,
  knowledge: {
    buildDisclosureViewer: () => null,
    buildViewer: async () => ({
      bypass: true,
      userId: s.userId,
      visibleAgentIds: new Set<string>(),
    }) as never,
    filterReadablePages: async (_viewer, pages) => [...pages],
    provider: createNativeKnowledgeProvider(s.prisma, {}),
  },
  prisma: s.prisma,
  scopes: ['documents_read', 'documents_write'],
  spreadsheet: s.service,
  ...overrides,
})

export const cleanup = async (s: Seed): Promise<void> => {
  await s.prisma.organization.delete({ where: { id: s.organizationId } }).catch(() => undefined)
  await s.prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
}
