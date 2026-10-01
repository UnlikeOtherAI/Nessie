import { Prisma } from '@prisma/client'
import { liveTeamAdmissionFixture } from '../../../runtime/test/helpers/live-team-admission-fixture.js'

export const scopedColumns = {
  channelId: 'channel_id',
  organizationId: 'organization_id',
  privateToAgentId: 'private_to_agent_id',
  projectId: 'project_id',
  sensitivityTier: 'sensitivity_tier',
  teamId: 'team_id',
  threadId: 'thread_id',
  userId: 'user_id',
  visibility: 'visibility',
}

export const organizationId = '00000000-0000-4000-8000-000000000001'
export const otherOrganizationId = '00000000-0000-4000-8000-000000000002'
export const projectId = '00000000-0000-4000-8000-000000000003'
export const spaceId = '00000000-0000-4000-8000-000000000004'
export const pageId = '00000000-0000-4000-8000-000000000005'
export const parentPageId = '00000000-0000-4000-8000-000000000006'
export const activeTeamId = '00000000-0000-4000-8000-000000000007'
export const personId = '00000000-0000-4000-8000-000000000008'
export const now = new Date('2026-05-31T10:00:00.000Z')

export const providerAuthority = () => liveTeamAdmissionFixture(false, {
  organizationId,
  teamId: activeTeamId,
  principalId: personId,
})

export type QueryArgs = {
  data?: Record<string, unknown>
  include?: unknown
  orderBy?: unknown
  select?: Record<string, unknown>
  where?: Record<string, unknown>
}

export const versionConflictError = () =>
  new Prisma.PrismaClientKnownRequestError(
    'Unique constraint failed on the fields: (`page_id`,`version_number`)',
    {
      clientVersion: 'test',
      code: 'P2002',
      meta: { target: ['page_id', 'version_number'] },
    },
  )

export const pageRow = (
  input: {
    id?: string
    latestVersionNumber?: number
    organizationId?: string
    parentPageId?: string | null
    status?: 'draft' | 'published' | 'archived'
    taskId?: string | null
    teamId?: string | null
  } = {},
) => ({
  id: input.id ?? pageId,
  spaceId,
  title: 'Runbook',
  summary: 'Ops runbook',
  metadata: null,
  parentPageId: input.parentPageId ?? null,
  position: 0,
  status: input.status ?? 'draft',
  publishedVersionId: null,
  privateToAgentId: null,
  taskId: input.taskId ?? null,
  organizationId: input.organizationId ?? organizationId,
  projectId,
  teamId: input.teamId ?? null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'project',
  sensitivityTier: 'normal',
  createdBy: 'user-1',
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
  labels: [{ name: 'ops', normalizedName: 'ops' }],
  versions: [{
    id: `version-${input.latestVersionNumber ?? 1}`,
    pageId: input.id ?? pageId,
    versionNumber: input.latestVersionNumber ?? 1,
    body: '# Runbook',
    bodyRef: null,
    authorType: 'user',
    authorId: 'user-1',
    changeComment: null,
    createdAt: now,
    basisScopes: [],
    disclosureSources: [],
  }],
  publishedVersion: null,
})


export const spaceRow = (members: Array<{ userId: string | null; agentId: string | null }> = []) => ({
  id: spaceId,
  name: 'Engineering',
  description: null,
  metadata: null,
  ownerAgentId: null,
  writeRestricted: false,
  members,
  organizationId,
  projectId,
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'project',
  sensitivityTier: 'normal',
  privateToAgentId: null,
  createdBy: 'user-1',
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
})

