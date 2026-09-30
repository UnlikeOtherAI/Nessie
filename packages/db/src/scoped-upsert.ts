import type { Prisma } from '@prisma/client'

import { type AdmittedTeamScope, TeamScopeError } from './team-data-scope.js'

// Active-only SQL keys cannot be PostgreSQL's unqualified ON CONFLICT target.
// Use real pinned delegates under the same structural lock as database guards.
export const upsertInScopedTransaction = async (
  tx: Prisma.TransactionClient, delegate: object, input: unknown, scope: AdmittedTeamScope,
): Promise<unknown> => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TeamScopeError('Invalid upsert input.')
  const args = input as Record<string, unknown>
  const allowed = new Set(['where', 'create', 'update', 'select', 'include', 'omit'])
  if (Object.keys(args).some((key) => !allowed.has(key))) throw new TeamScopeError('Invalid upsert option.')
  await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtextextended(
    'nessie.parent.metadata.v1:'||$1::text||':'||$2::text,2300))`, scope.organizationId, scope.teamId)
  const call = (method: string, value: Record<string, unknown>): Promise<unknown> => {
    const operation = Reflect.get(delegate, method) as ((args: Record<string, unknown>) => Promise<unknown>) | undefined
    if (typeof operation !== 'function') throw new TeamScopeError('Unknown delegate operation.')
    return Reflect.apply(operation, delegate, [value])
  }
  const existing = await call('findUnique', { where: args.where })
  const selection = Object.fromEntries(['select', 'include', 'omit']
    .filter((key) => args[key] !== undefined).map((key) => [key, args[key]]))
  return existing === null
    ? call('create', { data: args.create, ...selection })
    : call('update', { where: args.where, data: args.update, ...selection })
}
