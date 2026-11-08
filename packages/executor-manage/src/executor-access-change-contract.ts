import { ExecutorStandingPolicyAccessChangeSchema, ImplementedExecutorOperationKeySchema,
  type ExecutorStandingPolicyAccessChange, type ImplementedExecutorOperationKey } from '@nessie/schemas'
import type { ExecutorLifecycleAction } from './executor-lifecycle.js'

export type ExecutorAccessChange =
  | { kind: 'agent_executor_access'; agentId: string; state: 'allowed' | 'denied' }
  | {
      kind: 'private_assignment'
      action: 'set'
      assignment:
        | { principalKind: 'user'; userId: string; role: 'use' | 'admin' }
        | { principalKind: 'agent'; agentId: string; role: 'use' }
    }
  | {
      kind: 'private_assignment'
      action: 'remove'
      principal:
        | { principalKind: 'user'; userId: string }
        | { principalKind: 'agent'; agentId: string }
    }
  | {
      kind: 'agent_operation_grant'
      agentId: string
      operationKey: ImplementedExecutorOperationKey
      state: 'allowed' | 'denied'
    }
  | {
      /**
       * The whole suite this executor offers, in one prepared change.
       *
       * It names no operation key: "access to an executor" is access to
       * everything on it, so the set is derived from the active capability
       * revision when the change is applied, never picked by whoever prepared
       * it.
       */
      kind: 'agent_executor_grant'
      agentId: string
      state: 'allowed' | 'denied'
    }
  | {
      kind: 'lifecycle'
      action: ExecutorLifecycleAction
    }
  | {
      kind: 'descriptor_review'
      revision: number
      status: 'active' | 'disabled'
    }
  /**
   * A trigger's standing machine access: one confirmation for every pool
   * machine's assignment, grant and tool enablement and the policy itself
   * (docs/standards/ticket-work.md). It is applied by the confirming
   * service's `applyPolicy`, never by `applyChange`: the policy, its
   * trigger and its ticket work are not this package's to write.
   */
  | ExecutorStandingPolicyAccessChange

export type PreparedExecutorAccessChange = {
  accessChangeId: string
  confirmationToken: string
  executorId: string
  expiresAt: Date
  requiresFreshVerification: boolean
}

export type StoredAccessChange = {
  authorizationRevision: number
  change: ExecutorAccessChange
  requiresFreshVerification: boolean
  humanAuthority?: unknown
  targetUoaSubject?: string | null
}

export const requiresFreshExecutorVerification = (change: ExecutorAccessChange): boolean =>
  (change.kind === 'private_assignment' && (change.action === 'set'
    ? change.assignment.principalKind === 'user' : change.principal.principalKind === 'user'))
  // The machine's reviewed capabilities are verified once. Its administrator
  // can add or remove agents inside that boundary with an ordinary confirmation.
  // Disconnecting or deleting a machine is deliberately absent: it only takes
  // access away, the daemon's next connection is refused, and the machine can
  // pair again. A kill switch must never be harder to reach than what it stops.
  || (change.kind === 'descriptor_review' && change.status === 'active')
  // A standing policy lets colleagues start commands on the machine as its
  // owner: the widest thing this door confirms.
  || change.kind === 'standing_policy'

const isPrincipal = (value: unknown): value is { principalKind: 'user'; userId: string } | {
  principalKind: 'agent'
  agentId: string
} => {
  if (typeof value !== 'object' || value === null) return false
  const principal = value as Record<string, unknown>
  return (principal.principalKind === 'user' && typeof principal.userId === 'string')
    || (principal.principalKind === 'agent' && typeof principal.agentId === 'string')
}

const isAssignment = (value: unknown): value is
  | { principalKind: 'user'; userId: string; role: 'use' | 'admin' }
  | { principalKind: 'agent'; agentId: string; role: 'use' } => {
  if (!isPrincipal(value)) return false
  const assignment = value as Record<string, unknown>
  return (assignment.principalKind === 'user'
    && (assignment.role === 'use' || assignment.role === 'admin'))
    || (assignment.principalKind === 'agent' && assignment.role === 'use')
}

export const parseStoredAccessChange = (value: unknown): StoredAccessChange | null => {
  if (typeof value !== 'object' || value === null) return null
  const stored = value as Partial<StoredAccessChange>
  if (!Number.isInteger(stored.authorizationRevision) || !stored.change) return null
  const { change } = stored
  if (change.kind === 'private_assignment') {
    if (change.action === 'set' && isAssignment(change.assignment)) {
      return stored as StoredAccessChange
    }
    if (change.action === 'remove' && isPrincipal(change.principal)) {
      return stored as StoredAccessChange
    }
  }
  if (
    change.kind === 'agent_operation_grant'
    && typeof change.agentId === 'string'
    && ImplementedExecutorOperationKeySchema.safeParse(change.operationKey).success
    && (change.state === 'allowed' || change.state === 'denied')
  ) {
    return stored as StoredAccessChange
  }
  if (
    (change.kind === 'agent_executor_grant' || change.kind === 'agent_executor_access')
    && typeof change.agentId === 'string'
    && (change.state === 'allowed' || change.state === 'denied')
  ) {
    return stored as StoredAccessChange
  }
  if (
    change.kind === 'lifecycle'
    && ['pause', 'resume', 'drain', 'revoke', 'remove'].includes(change.action)
  ) {
    return stored as StoredAccessChange
  }
  if (change.kind === 'standing_policy' && ExecutorStandingPolicyAccessChangeSchema.safeParse(change).success) {
    return stored as StoredAccessChange
  }
  if (
    change.kind === 'descriptor_review'
    && Number.isInteger(change.revision)
    && change.revision > 0
    && (change.status === 'active' || change.status === 'disabled')
  ) {
    return stored as StoredAccessChange
  }
  return null
}
