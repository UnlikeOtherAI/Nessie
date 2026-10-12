import { CLOUD_BROWSER_TOOL_IDS, KELPIE_TOOL_IDS } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'

export const BROWSER_GRANT_REVOKED_MESSAGE =
  'Browser access for this agent was switched off, so it cannot use the browser any more.'

export const isLiveBrowserOperation = (name: string): boolean =>
  (CLOUD_BROWSER_TOOL_IDS as readonly string[]).includes(name) || KELPIE_TOOL_IDS.has(name)

/** One live-policy read for an inference's browser availability projection. */
export const revokedBrowserOperations = async (
  prisma: Pick<PrismaClient, 'agent'>,
  input: { agentId: string; names: readonly string[];
    allows: (name: string, policy: Record<string, boolean> | null) => boolean },
): Promise<ReadonlySet<string>> => {
  const names = input.names.filter(isLiveBrowserOperation)
  if (!names.length) return new Set()
  const current = await prisma.agent.findUnique({ where: { id: input.agentId }, select: { toolPolicy: true } })
  return new Set(names.filter(name => !current || !input.allows(name,
    (current.toolPolicy ?? null) as Record<string, boolean> | null)))
}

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
  return (await revokedBrowserOperations(prisma, { agentId: input.agentId, names: [input.toolName],
    allows: (_name, policy) => input.allows(policy) })).has(input.toolName)
}
