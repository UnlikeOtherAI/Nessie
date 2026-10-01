import type { PrismaClient } from '@prisma/client'
import type { FastifyReply } from 'fastify'

import { sendApiError } from '../lib/api.js'

export type MembershipGatePrisma = Pick<PrismaClient, 'organization' | 'team'>

/**
 * Organisation and Team roster mutations require their fixed directory
 * producer. UOA deployments use the UOA roster routes; unsupported local
 * management refuses before querying or changing protected identity rows.
 * Product Project/Channel membership is handled by its own original-Team rules.
 */
export const requireUnboundMembershipManagement = async (
  _prisma: MembershipGatePrisma,
  reply: FastifyReply,
  _input: { organizationId: string; teamId?: string },
): Promise<boolean> => {
  sendApiError(reply, 403, 'LOCAL_MEMBERSHIP_MANAGEMENT_DISABLED',
    'Local membership and role management is unavailable.')
  return false
}
