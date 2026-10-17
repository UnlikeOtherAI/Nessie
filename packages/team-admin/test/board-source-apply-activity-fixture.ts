import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  type NormalisedComment,
  type NormalisedItem,
} from '@nessie/board-sources'
import type { FileService } from '@nessie/runtime'

import type { ActivitySourceContext } from '../src/board-source-apply-activity.js'
import type { BoardSourceApplyContext } from '../src/board-source-apply.js'

/**
 * The comment, label and file halves of the board-source import, against a
 * real database with a stand-in adapter and a stand-in file store. Real rows,
 * because every rule here is a uniqueness key or a partition of existing rows
 * — exactly what an in-memory fake would model by construction.
 */

export const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

export const MIB = 1024 * 1024
export const SHOT = 'https://uploads.linear.app/ws/1/screen.png'
export const CLIP = 'https://uploads.linear.app/ws/2/clip.gif'

export const item = (over: Partial<NormalisedItem> = {}): NormalisedItem => ({
  externalId: 'issue-1',
  externalKey: 'ENG-1',
  url: 'https://linear.app/acme/issue/ENG-1',
  title: 'Mirror the thread',
  description: `Broken: ![shot](${SHOT})`,
  stateId: 'state-todo',
  stateName: 'Todo',
  assignee: null,
  priority: 'high',
  dueDate: null,
  labels: [],
  fields: {},
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-02T00:00:00.000Z',
  archived: false,
  ...over,
})

export const comment = (over: Partial<NormalisedComment> = {}): NormalisedComment => ({
  externalId: 'comment-1',
  issueExternalId: 'issue-1',
  body: 'First',
  author: { externalUserId: 'linear-alice', displayName: 'Alice Upstream' },
  createdAt: '2026-09-03T00:00:00.000Z',
  updatedAt: '2026-09-03T00:00:00.000Z',
  url: 'https://linear.app/acme/issue/ENG-1#comment-1',
  ...over,
})

export type Seed = {
  organizationId: string
  projectId: string
  teamId: string
  sourceId: string
  userId: string
  ownerUserId: string
  /** The project's default board — where a synced ticket and its labels land. */
  defaultBoardId: string
}

export const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Activity tester', email: `activity-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `activity-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `activity-team-${suffix}`, projectId: project.id },
  })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const board = await prisma.board.create({
    data: {
      projectId: project.id,
      organizationId: organization.id,
      name: 'Dev',
      isDefault: true,
      position: 0,
    },
  })
  export const connection = await prisma.boardSourceConnection.create({
    data: {
      organizationId: organization.id,
      ownerUserId: user.id,
      provider: 'linear',
      externalAccountId: `acct-${suffix}`,
      externalTenantId: `tenant-${suffix}`,
    },
  })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: organization.id,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Engineering',
      container: { teamId: `team-${suffix}` },
      containerKey: `team-${suffix}`,
      createdByUserId: user.id,
      fieldMappings: [{ externalKey: 'labels', externalLabel: 'Labels', target: 'native:labels' }],
    },
  })
  return {
    organizationId: organization.id,
    projectId: project.id,
    teamId: team.id,
    sourceId: source.id,
    userId: user.id,
    ownerUserId: user.id,
    defaultBoardId: board.id,
  }
}

export const applyContext = (seeded: Seed): BoardSourceApplyContext => ({
  id: seeded.sourceId,
  organizationId: seeded.organizationId,
  projectId: seeded.projectId,
  provider: 'linear',
  stateMapping: [
    { externalStateId: 'state-todo', externalStateName: 'Todo', category: 'todo', isDefaultForCategory: true },
  ],
  fieldMappings: [{ externalKey: 'labels', externalLabel: 'Labels', target: 'native:labels' }],
  identityByExternalUserId: new Map(),
})

export const activityContext = (seeded: Seed, identities = new Map()): ActivitySourceContext => ({
  id: seeded.sourceId,
  organizationId: seeded.organizationId,
  projectId: seeded.projectId,
  provider: 'linear',
  identityByExternalUserId: identities,
})

export const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.attachment.deleteMany({ where: { organizationId: seeded.organizationId } })
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}

/** A file store that keeps nothing but a row, and says what it was handed. */
export const standInFileService = (prisma: PrismaClient, seen: { stores: number }) =>
  ({
    store: async (input) => {
      seen.stores += 1
      let bytes = 0
      for await (const chunk of input.body) bytes += (chunk as Buffer).byteLength
      const attachment = await prisma.attachment.create({
        data: {
          organizationId: input.organizationId,
          uploaderId: input.uploaderId,
          kind: 'image',
          mime: input.mime,
          filename: input.filename,
          sizeBytes: BigInt(bytes),
          storageKey: `${input.organizationId}/${randomUUID()}`,
        },
      })
      return { attachment, bytesWritten: bytes }
    },
  }) as Pick<FileService, 'store'>

export const connection = (seeded: Seed) => ({
  connectionId: 'connection',
  organizationId: seeded.organizationId,
  ownerUserId: seeded.ownerUserId,
  provider: 'linear' as const,
  externalAccountId: 'acct',
  externalTenantId: 'tenant',
  credential: { accessToken: 'token', scopes: [] },
})

