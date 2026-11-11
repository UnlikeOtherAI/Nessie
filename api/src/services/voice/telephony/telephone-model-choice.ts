import type { PrismaClient } from '@prisma/client'
import { VoiceSessionProviderSchema, type VoiceSessionProvider } from './ledger-telephone-models.js'

export type TelephoneModelChoice = { provider: VoiceSessionProvider; model: string; voice: string }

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
  const provider = VoiceSessionProviderSchema.safeParse(choice.provider)
  if (!choice.enabled || !provider.success || !choice.model || !choice.voice) return null
  return { provider: provider.data, model: choice.model, voice: choice.voice }
}
