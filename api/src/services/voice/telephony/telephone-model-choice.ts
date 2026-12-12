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
  const raw = agent.telephoneVoice
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT
  const choice = raw as { enabled?: unknown; provider?: unknown; model?: unknown; voice?: unknown }
  if (!choice.enabled || choice.provider !== 'openai' || typeof choice.model !== 'string' || !choice.model
    || typeof choice.voice !== 'string' || !choice.voice) return null
  return { provider: 'openai', model: choice.model, voice: choice.voice }
}
