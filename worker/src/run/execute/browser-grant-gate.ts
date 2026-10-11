import { CLOUD_BROWSER_TOOL_IDS, KELPIE_TOOL_IDS } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'

export const BROWSER_GRANT_REVOKED_MESSAGE =
  'Browser access for this agent was switched off, so it cannot use the browser any more.'

/**
 * Run setup reads the agent's tool policy once (`run-setup.ts`). The browser
 * acts in real signed-in accounts, so a browser verb is decided again on the
 * grant as it stands now: switching an agent's Browser off refuses its next
 * browser call in a run already going. Only the browser verbs pay this read;
 * `allows` is the same registry decision the call already passed on the
 * run's own policy.
 */
export const browserGrantRevoked = async (
  prisma: Pick<PrismaClient, 'agent'>,
  input: { agentId: string; toolName: string; allows: (toolPolicy: Record<string, boolean> | null) => boolean },
): Promise<boolean> => {
  if (!(CLOUD_BROWSER_TOOL_IDS as readonly string[]).includes(input.toolName)
    && !KELPIE_TOOL_IDS.has(input.toolName)) return false
  const current = await prisma.agent.findUnique({ where: { id: input.agentId }, select: { toolPolicy: true } })
  return !input.allows((current?.toolPolicy ?? null) as Record<string, boolean> | null)
}
