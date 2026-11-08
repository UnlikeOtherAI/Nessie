import type { Prisma, PrismaClient } from '@prisma/client'
import { LOCAL_CLI_ENGINES, LocalCliEngineSchema, ObservedLocalModelSchema, type LocalCliEngine } from '@nessie/schemas'

type Database = PrismaClient | Prisma.TransactionClient

/**
 * Why Claude Code or Codex on a computer cannot answer now
 * (executor/docs/local-cli-engines.md → "Register"): the computer withdrew it
 * (switched off there, signed out, or not installed), its owner paused the
 * computer there, the computer is offline, or its last report shows the CLI
 * gone or signed out before the withdrawal arrived.
 */
export type LocalCliHostRefusal = 'offline' | 'paused' | 'turned_off' | 'not_installed' | 'signed_out'

export type LocalCliHostFacts = {
  cliEngine: string | null
  executorId: string | null
  inventory: unknown
  inventoryObservedAt: Date | null
  lastSeenAt: Date | null
  withdrawnAt: Date | null
  /** Why the computer withdrew it: `switched_off`, `signed_out` or `not_installed`. */
  withdrawnReason: string | null
}

/** A withdrawal names its stop; an older row without a reason was switched off. */
const WITHDRAWN: Readonly<Record<string, LocalCliHostRefusal>> = {
  switched_off: 'turned_off', signed_out: 'signed_out', not_installed: 'not_installed',
}

/** The stop a withdrawal names. */
export const localCliWithdrawalRefusal = (reason: string | null): LocalCliHostRefusal =>
  WITHDRAWN[reason ?? ''] ?? 'turned_off'

export type LocalCliComputer = { label: string; ownerPausedAt: Date | null }

const FRESH_MS = 60_000

/** The computer behind a `local_cli` host, read live; its name is the one people see. */
export const readLocalCliComputer = async (db: Database, host: {
  executorId: string | null; organizationId: string; custodianUserId: string
}): Promise<LocalCliComputer | null> => host.executorId ? db.executor.findFirst({ where: { id: host.executorId,
  organizationId: host.organizationId, pairingOwnerUserId: host.custodianUserId, removedAt: null },
select: { label: true, ownerPausedAt: true } }) : null

/** The first thing stopping a CLI engine host, or null while it can take a turn. */
export const localCliHostRefusal = (host: LocalCliHostFacts, computer: LocalCliComputer | null,
  modelName: string, now = new Date()): LocalCliHostRefusal | null => {
  if (host.withdrawnAt) return localCliWithdrawalRefusal(host.withdrawnReason)
  if (computer?.ownerPausedAt) return 'paused'
  if (!computer || !host.lastSeenAt || host.lastSeenAt.getTime() + FRESH_MS <= now.getTime()) return 'offline'
  const models = ObservedLocalModelSchema.array().safeParse(host.inventory)
  const model = models.success && host.inventoryObservedAt && host.inventoryObservedAt.getTime() + FRESH_MS
    > now.getTime() ? models.data.find((item) => item.name === modelName && item.cliEngine) : undefined
  if (!model) return 'not_installed'
  return model.cliEngineState === 'ready' ? null : 'signed_out'
}

/** The engine a `local_cli` host row serves. */
export const localCliHostEngine = (host: { cliEngine: string | null }): LocalCliEngine | null => {
  const parsed = LocalCliEngineSchema.safeParse(host.cliEngine)
  return parsed.success ? parsed.data : null
}

/** The plain sentence a person reads when an agent on this engine cannot run. */
export const localCliRefusalSentence = (refusal: LocalCliHostRefusal, engine: LocalCliEngine,
  computerLabel: string): string => {
  const { label, program } = LOCAL_CLI_ENGINES[engine]
  switch (refusal) {
    case 'offline': return `${computerLabel} is offline, so ${label} there cannot answer`
    case 'paused': return `${computerLabel} is paused on the computer, so ${label} there cannot answer`
    case 'turned_off': return `${label} is turned off on ${computerLabel}. Its owner can turn on Make available `
      + 'for it in Nessie Computer there'
    case 'not_installed': return `${label} is no longer installed on ${computerLabel}`
    case 'signed_out': return `${label} on ${computerLabel} is signed out. Run \`${program}\` on that computer `
      + 'to sign in'
  }
}
