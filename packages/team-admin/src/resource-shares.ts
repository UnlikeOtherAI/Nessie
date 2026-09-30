import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, ResourceShareAccess, ResourceShareScope } from '@nessie/schemas'
import type { ResourceShareTransitionResult } from './resource-share-audit.js'
import { ResourceShareLifecycleError } from './resource-share-lifecycle-errors.js'

export type { ResourceShareTransitionResult } from './resource-share-audit.js'
export { ResourceShareLifecycleError, type ResourceShareLifecycleErrorCode } from './resource-share-lifecycle-errors.js'

/** Legacy cross-Team offers cannot grant product-content admission. Native Team membership remains the doorway. */
export type ResourceShareLifecycleActor = AuthorizedActionContext

export type ResourceShareLifecycleDependencies = {
  authorizeRecipientTeamManager: (
    prisma: PrismaClient,
    input: {
      actor: ResourceShareLifecycleActor
      recipientExternalOrgId: string
      recipientExternalTeamId: string
      recipientOrganizationId: string
      recipientTeamId: string
    },
  ) => Promise<boolean>
  authorizeSourceManager: (
    prisma: PrismaClient,
    input: {
      actor: ResourceShareLifecycleActor
      projectId: string
      sourceOrganizationId: string
      sourceTeamId: string
    },
  ) => Promise<boolean>
  isSharingEnabled?: () => boolean
  isSharingPolicyEligible: (
    prisma: PrismaClient,
    input: {
      projectId: string
      recipientOrganizationId: string
      recipientTeamId: string
      sourceOrganizationId: string
      sourceTeamId: string
    },
  ) => Promise<boolean>
  now?: () => Date
}

export type CreateResourceShareInput = {
  access: ResourceShareAccess
  actor: ResourceShareLifecycleActor
  boardId?: string
  expiresAt?: Date | null
  projectId: string
  recipientOrganizationId: string
  recipientTeamId: string
  scope: ResourceShareScope
}

export type ResourceShareDecisionInput = {
  actor: ResourceShareLifecycleActor
  expectedRevision: number
  shareId: string
}

export const createResourceShare = async (
  _prisma: PrismaClient,
  _input: CreateResourceShareInput,
  _deps: ResourceShareLifecycleDependencies,
): Promise<ResourceShareTransitionResult> => { throw new ResourceShareLifecycleError('denied') }

const refuseDecision = async (
  _prisma: PrismaClient,
  _input: ResourceShareDecisionInput,
  _deps: ResourceShareLifecycleDependencies,
): Promise<ResourceShareTransitionResult> => { throw new ResourceShareLifecycleError('denied') }

export const acceptResourceShare = refuseDecision
export const declineResourceShare = refuseDecision
export const revokeResourceShare = refuseDecision

/** Historical offers are sealed by the cutover; no content admission can resurrect or retire them online. */
export const expireResourceShare = async (
  _prisma: PrismaClient,
  _input: { expectedRevision: number; requestId: string; shareId: string },
  _deps: Pick<ResourceShareLifecycleDependencies, 'now'>,
): Promise<ResourceShareTransitionResult> => { throw new ResourceShareLifecycleError('denied') }
