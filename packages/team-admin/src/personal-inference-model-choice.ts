import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { ExecutorInferenceSourceSchema, sameExecutorInferenceSource, type ObservedLocalModel } from '@nessie/schemas'

type Database = PrismaClient | Prisma.TransactionClient
export const personalConnectionModelKey = (hostId: string): string => 'localInference.chatgptModel.' + hostId

/** A product choice, never a provider credential or an identity authority. */
export const PersonalConnectionModelChoiceSchema = z.object({
  revision: z.number().int().positive(),
  modelName: z.string().min(1).max(200),
  displayName: z.string().min(1).max(200),
  manifestDigest: z.string().regex(/^[a-f0-9]{64}$/),
  providerModelId: z.string().min(1),
  inferenceSource: ExecutorInferenceSourceSchema,
}).strict()
export type PersonalConnectionModelChoice = z.infer<typeof PersonalConnectionModelChoiceSchema>
export type PersonalConnectionModelScope = { organizationId: string; ownerUserId: string; hostId: string }

export const readPersonalConnectionModel = async (db: Database, input: PersonalConnectionModelScope) => {
  const row = await db.scopedSetting.findFirst({ where: { organizationId: input.organizationId,
    scope: 'user', userId: input.ownerUserId, key: personalConnectionModelKey(input.hostId) }, select: { value: true } })
  return row ? PersonalConnectionModelChoiceSchema.parse(row.value) : null
}

/** A configured connection offers only the exact account/model the owner chose.
 * An absent choice retains existing per-agent selection. Invalid data never widens it. */
export const personalConnectionModelMatches = (choice: PersonalConnectionModelChoice | null,
  model: Pick<ObservedLocalModel, 'name' | 'manifestDigest' | 'providerModelId' | 'inferenceSource'>): boolean =>
  choice === null || choice.modelName === model.name && choice.manifestDigest === model.manifestDigest
    && choice.providerModelId === model.providerModelId
    && sameExecutorInferenceSource(choice.inferenceSource, model.inferenceSource)
