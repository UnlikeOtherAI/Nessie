import type { PrismaClient } from '@prisma/client'

export type TelephoneModelChoice = { provider: 'openai'; model: string; voice: string }

const DEFAULT: TelephoneModelChoice = { provider: 'openai', model: 'gpt-realtime-2.1', voice: 'marin' }

/** Model choice is pinned before call admission; Ledger independently checks paid entitlement. */
export const resolveTelephoneModel = async (
  prisma: PrismaClient, agentId: string,
): Promise<TelephoneModelChoice | null> => {
  const agent = await prisma.agent.findFirst({ where: { id: agentId, deletedAt: null },
    select: { id: true, telephoneVoice: true } })
  if (!agent) return null
  const choice = agent.telephoneVoice
  if (!choice) return DEFAULT
  if (!choice.enabled || choice.provider !== 'openai' || !choice.model || !choice.voice) return null
  return { provider: 'openai', model: choice.model, voice: choice.voice }
}
