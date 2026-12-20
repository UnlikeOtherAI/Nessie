import { IssuerAttemptSchema, type IssuerAttempt } from './attempts'
import { readStored, writeStored } from '../../lib/draft-storage'
import { scopedContentStorageKey } from '../../lib/team-content-context'
import type { FinanceNativeReceipt } from '@nessie/schemas'
import type { IssuerScope } from './model'

const prefix = (entityScope?: string | null) => scopedContentStorageKey(
  entityScope && entityScope !== 'default'
    ? `finance-native-issuer-attempt:${entityScope}:`
    : 'finance-native-issuer-attempt:',
)

/** Separate immutable keys retain both original attempts when two tabs save competing versions. */
export const retainIssuerAttempt = (attempt: IssuerAttempt, entityScope?: string | null): boolean => {
  const start = prefix(entityScope); if (!start) return false
  const key = start + attempt.command.key
  const existing = readStored(key)
  if (existing !== null) return JSON.stringify(existing) === JSON.stringify(attempt)
  return writeStored(key, attempt)
}

export const resolveIssuerAttempt = (attempt: IssuerAttempt, entityScope?: string | null): boolean => {
  const start = prefix(entityScope)
  return Boolean(start && writeStored(start + attempt.command.key + ':resolved', true))
}

export const pendingIssuerAttempts = (
  scope: Pick<IssuerScope, 'organizationId' | 'teamId'>,
  entityScope?: string | null,
): IssuerAttempt[] => {
  const start = prefix(entityScope); if (!start) return []
  const attempts: IssuerAttempt[] = []
  try {
    for (let index = 0; index < window.localStorage.length; index++) {
      const key = window.localStorage.key(index)
      if (!key?.startsWith(start) || key.endsWith(':resolved') || key.endsWith(':receipt')) continue
      // Avoid picking up entity-scoped keys when inspecting the legacy default namespace.
      if (!entityScope && key.slice(start.length).includes(':')) continue
      const parsed = IssuerAttemptSchema.safeParse(readStored(key))
      if (!parsed.success || readStored(key + ':resolved') === true) continue
      const command = parsed.data.command
      const ref = parsed.data.action === 'issuer.configure' ? parsed.data.command.configuration.reference : parsed.data.command.issuer
      if (ref.organizationId !== scope.organizationId || ref.teamId !== scope.teamId
        || key !== start + command.key) continue
      attempts.push(parsed.data)
      if (attempts.length === 100) break
    }
  } catch { throw new Error('Finance recovery storage is unavailable') }
  return attempts
}

export const retainIssuerReceipt = (
  attempt: IssuerAttempt,
  receipt: FinanceNativeReceipt,
  entityScope?: string | null,
): boolean => {
  const start = prefix(entityScope); if (!start) return false
  const key = start + attempt.command.key + ':receipt'
  const old = readStored(key)
  return old === null ? writeStored(key, receipt) : JSON.stringify(old) === JSON.stringify(receipt)
}
