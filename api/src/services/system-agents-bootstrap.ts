/**
 * Nessie's own agents — the Personal Assistant and every global-agent
 * blueprint — ensured under one person's original real-Team admission.
 * The assistant belongs to that person in that Team. Global blueprints repeat
 * per Team, and their home conversations repeat per person in that same Team.
 */
import type { PrismaClient } from '@prisma/client'

import { attemptGlobalAgentsBootstrap } from './global-agents.js'
import { ensurePersonalAssistantBootstrap } from './personal-assistant.js'

/**
 * The Team comes only from the independently verified original authority.
 * Input identifiers cannot select another Team or create a parallel hierarchy.
 */
export type SystemAgentsBootstrapInput = {
  organizationId: string
  userId: string
}

/**
 * Login and provisioning policy: the Personal Assistant is the product's
 * spine, so its failure propagates and the login fails rather than issuing a
 * session with no assistant; the global tier is best-effort and reported,
 * because a blueprint problem must never lock somebody out of their team.
 */
export const ensureSystemAgentsForMember = async (
  prisma: PrismaClient,
  input: SystemAgentsBootstrapInput,
  onGlobalAgentError: (error: unknown) => void,
): Promise<void> => {
  await ensurePersonalAssistantBootstrap(prisma, input)
  await attemptGlobalAgentsBootstrap(prisma, input, onGlobalAgentError)
}

/**
 * The same bootstrap where nothing may fail: a session that is rescoping into
 * an organisation has already consumed its upstream credential, so the switch
 * must land. Every failure is reported and the next interactive login retries
 * — both ensures are idempotent by construction.
 */
export const attemptSystemAgentsBootstrap = async (
  prisma: PrismaClient,
  input: SystemAgentsBootstrapInput,
  onError: (error: unknown) => void,
): Promise<void> => {
  try {
    await ensureSystemAgentsForMember(prisma, input, onError)
  } catch (error) {
    onError(error)
  }
}
