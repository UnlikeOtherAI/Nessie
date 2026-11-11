import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import {
  prepareExecutorOwnerPrincipal, consumeExecutorOwnerPrincipal,
  type ExecutorOwnerPrincipalInput, type PreparedExecutorOwnerPrincipal, type ExecutorOwnerAuthorityDeps,
} from './executor-owner-principal.js'

export type ExecutorPersonalPrincipalInput = ExecutorOwnerPrincipalInput
export type PreparedExecutorPersonalPrincipal = PreparedExecutorOwnerPrincipal
export type PersonalInferenceAuthorityDeps = ExecutorOwnerAuthorityDeps

/** Deployment mode does not own the computer's personal OAuth grant or inference. */
export const personalChatgptDeploymentAvailable = (config: Pick<NessieConfig, 'mode'>): boolean =>
  ['local', 'selfHosted', 'hosted'].includes(config.mode)

const requireDeployment = (input: ExecutorPersonalPrincipalInput): void => {
  if (!personalChatgptDeploymentAvailable(input.config)) throw new Error('CHATGPT_DEPLOYMENT_UNAVAILABLE')
}

export const prepareExecutorPersonalPrincipal = (prisma: PrismaClient, input: ExecutorPersonalPrincipalInput,
  deps: PersonalInferenceAuthorityDeps = {}): Promise<PreparedExecutorPersonalPrincipal> => {
  requireDeployment(input)
  return prepareExecutorOwnerPrincipal(prisma, input, deps)
}

export const consumeExecutorPersonalPrincipal = (db: PrismaClient | Prisma.TransactionClient,
  input: ExecutorPersonalPrincipalInput, prepared: PreparedExecutorPersonalPrincipal) => {
  requireDeployment(input)
  return consumeExecutorOwnerPrincipal(db, input, prepared)
}

export const resolveExecutorPersonalPrincipal = async (prisma: PrismaClient, input: ExecutorPersonalPrincipalInput,
  deps: PersonalInferenceAuthorityDeps = {}) => {
  const prepared = await prepareExecutorPersonalPrincipal(prisma, input, deps)
  return consumeExecutorPersonalPrincipal(prisma, input, prepared)
}
