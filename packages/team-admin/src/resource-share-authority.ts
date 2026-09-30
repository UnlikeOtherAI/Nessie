import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { freshTeamAuthority, type LiveEntitlements } from '@nessie/runtime'

import { canModifyProject } from './resource-authority.js'
import {
  resolveProjectAccess,
  type ProjectViewer,
} from './project-structure.js'

export type ResourceAccessAction = 'manage' | 'read' | 'write'

export type ResourceAccessActor = ProjectViewer & {
  uoaIdentity?: UoaSessionIdentity
}

export type ResourceAccessTarget =
  | {
      kind: 'project'
      projectId: string
      sourceOrganizationId: string
    }
  | {
      boardId: string
      kind: 'board'
      projectId: string
      sourceOrganizationId: string
    }

export type ResourceAccessInput = {
  action: ResourceAccessAction
  actor: ResourceAccessActor
  /** Required for every cross-organisation resource request. */
  shareId?: string
  target: ResourceAccessTarget
}

export type NativeResourceAccess = {
  kind: 'native'
  level: 'full' | 'limited'
  operations: readonly ResourceAccessAction[]
  target: ResourceAccessTarget
}

export type SharedBoardPublication = {
  fieldDefinitions: readonly {
    allowedOptionIds: readonly string[]
    fieldDefinitionId: string
  }[]
  iterations: readonly string[]
  resources: readonly string[]
  revision: number
}

export type SharedResourceAccess = {
  actor: {
    credentialEpoch: number
    organizationId: string
    recipientTeamId: string
    userId: string
    verifiedAt: Date
  }
  grant: {
    access: 'read' | 'write'
    effectiveRevision: number
    expiresAt: Date | null
    id: string
    revision: number
  }
  kind: 'shared'
  operations: readonly Exclude<ResourceAccessAction, 'manage'>[]
  publication: SharedBoardPublication | null
  source: {
    boardId: string | null
    organizationId: string
    projectId: string
    teamId: string
  }
  target: ResourceAccessTarget
}

export type ResourceAccessDenialReason =
  | 'grant_denied'
  | 'native_denied'
  | 'share_context_required'
  | 'sharing_disabled'
  | 'target_not_found'

export type ResourceAccessDecision =
  | NativeResourceAccess
  | SharedResourceAccess
  | { kind: 'denied'; reason: ResourceAccessDenialReason }

export type SharingPolicyContext = {
  actorOrganizationId: string
  projectId: string
  recipientTeamId: string
  sourceOrganizationId: string
  sourceTeamId: string
}

export type ResourceShareAuthorityDependencies = {
  canModifyNativeProject?: typeof canModifyProject
  isSharingEnabled?: () => boolean
  isSharingPolicyEligible?: (context: SharingPolicyContext) => Promise<boolean>
  now?: () => Date
  resolveLiveRecipientEntitlements?: (
    prisma: PrismaClient,
    actor: ResourceAccessActor,
  ) => Promise<LiveEntitlements>
  resolveNativeProjectAccess?: typeof resolveProjectAccess
}

const denied = (reason: ResourceAccessDenialReason): ResourceAccessDecision => ({
  kind: 'denied',
  reason,
})

const resolveNativeAccess = async (
  prisma: PrismaClient,
  input: ResourceAccessInput,
  deps: ResourceShareAuthorityDependencies,
): Promise<ResourceAccessDecision> => {
  const resolveRead = deps.resolveNativeProjectAccess ?? resolveProjectAccess
  const resolveWrite = deps.canModifyNativeProject ?? canModifyProject
  if (input.action === 'read') {
    const projectAccess = await resolveRead(prisma, input.actor, input.target.projectId)
    if (projectAccess === 'none') return denied('native_denied')
    if (input.target.kind === 'board' && projectAccess !== 'full') {
      return denied('native_denied')
    }
    const canModify = projectAccess === 'full'
      ? await resolveWrite(prisma, input.actor, input.target.projectId)
      : false
    return {
      kind: 'native',
      level: projectAccess,
      operations: canModify ? ['read', 'write', 'manage'] : ['read'],
      target: input.target,
    }
  }
  if (!(await resolveWrite(prisma, input.actor, input.target.projectId))) {
    return denied('native_denied')
  }
  return {
    kind: 'native',
    level: 'full',
    operations: ['read', 'write', 'manage'],
    target: input.target,
  }
}

/** Original-Team native entitlements are the only product-content access path. */
export const resolveResourceAccess = async (
  prisma: PrismaClient,
  input: ResourceAccessInput,
  deps: ResourceShareAuthorityDependencies = {},
): Promise<ResourceAccessDecision> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.principalKind !== 'user' || authority.scope.principalId !== input.actor.userId
    || authority.scope.organizationId !== input.actor.organizationId
    || authority.scope.organizationId !== input.target.sourceOrganizationId) return denied('native_denied')
  const project = await prisma.project.findFirst({
    where: { id: input.target.projectId, organizationId: authority.scope.organizationId,
      teamId: authority.scope.teamId, deletedAt: null }, select: { id: true },
  })
  if (!project) return denied('native_denied')
  if (input.target.kind === 'board') {
    const board = await prisma.board.findFirst({
      where: { id: input.target.boardId, organizationId: authority.scope.organizationId,
        teamId: authority.scope.teamId, projectId: project.id }, select: { id: true },
    })
    if (!board) return denied('native_denied')
  }
  await freshTeamAuthority()
  const decision = await resolveNativeAccess(prisma, input, deps)
  await freshTeamAuthority()
  return decision
}
