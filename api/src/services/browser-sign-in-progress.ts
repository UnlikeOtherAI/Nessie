import type { PrismaClient } from '@prisma/client'

/** Direct use and this agent's person-resumed use are the same hand-back proof. */
export const browserSignInProof = async (
  prisma: PrismaClient,
  input: { agentBrowserId: string; agentId: string; userId: string; createdAt: Date },
): Promise<{ signedIn: boolean; state: 'waiting' | 'open' | 'signed_in' }> => {
  const [signedIn, open] = await Promise.all([
    prisma.agentBrowserLogin.count({
      where: { agentBrowserId: input.agentBrowserId, userId: input.userId, lastSignedInAt: { gte: input.createdAt } },
    }),
    prisma.cloudBrowserSession.count({
      where: {
        browser: { agentBrowserId: input.agentBrowserId },
        OR: [{ agentId: null }, { agentId: input.agentId, runId: null }],
        requestedByUserId: input.userId,
        status: { in: ['allocating', 'active', 'releasing'] },
        expiresAt: { gt: new Date() },
      },
    }),
  ])
  return { signedIn: signedIn > 0, state: open > 0 ? 'open' : signedIn > 0 ? 'signed_in' : 'waiting' }
}

export const browserSignInProgress = async (
  prisma: PrismaClient,
  input: { agentBrowserId: string; agentId: string; userId: string; createdAt: Date },
): Promise<'waiting' | 'open' | 'signed_in'> => (await browserSignInProof(prisma, input)).state
