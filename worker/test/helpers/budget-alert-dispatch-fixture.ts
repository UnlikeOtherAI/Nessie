import { AsyncLocalStorage } from 'node:async_hooks'

import { requireAdmittedTeamScope } from '@nessie/db'
import { currentTeamAuthority } from '@nessie/runtime'
import { BudgetAlertDispatchJobPayloadSchema, type BudgetAlertDispatchJobPayload } from '@nessie/schemas'

import { captureWorkerClaimGuard } from '../../src/authority/claim-context.js'

type BudgetAlertDispatchFixture = Readonly<{
  authorUserId: string
  organizationId: string
  payload: BudgetAlertDispatchJobPayload
  teamId: string
}>

const activeBudgetAlertDispatch = new AsyncLocalStorage<BudgetAlertDispatchFixture>()

export const originalBudgetAlertDispatchFixture = (
  input: BudgetAlertDispatchFixture,
): BudgetAlertDispatchFixture => {
  const payload = BudgetAlertDispatchJobPayloadSchema.strict().parse(input.payload)
  if (payload.organizationId !== input.organizationId
    || (payload.scopeType === 'team' && payload.scopeId !== input.teamId)
    || (payload.scopeType === 'organization' && payload.scopeId !== input.organizationId)) {
    throw new Error('The budget alert source scope differs from its payload.')
  }
  return Object.freeze({ ...input, payload })
}

export const withOriginalBudgetAlertDispatchFixture = <T>(
  fixture: BudgetAlertDispatchFixture,
  body: () => Promise<T>,
): Promise<T> => activeBudgetAlertDispatch.run(fixture, body)

export const hasOriginalBudgetAlertDispatchFixture = (): boolean =>
  activeBudgetAlertDispatch.getStore() !== undefined

const requireBudgetAlertDispatch = (): BudgetAlertDispatchFixture => {
  const fixture = activeBudgetAlertDispatch.getStore()
  if (!fixture) throw new Error('An explicit original budget-alert queue source fixture is required.')
  captureWorkerClaimGuard()()
  const scope = requireAdmittedTeamScope()
  const authority = currentTeamAuthority()
  if (!authority || authority.scope !== scope || scope.authorityKind !== 'job_claim'
    || scope.principalKind !== 'user' || scope.principalId !== fixture.authorUserId
    || scope.organizationId !== fixture.organizationId || scope.teamId !== fixture.teamId) {
    throw new Error('The budget-alert source does not match the original admitted worker claim.')
  }
  return fixture
}

/** The fixed source SELECT plus the standard serving transaction frame are simulated. */
export const readBudgetAlertDispatchUnitSql = (sql: string): Array<Record<string, unknown>> | undefined => {
  if (!activeBudgetAlertDispatch.getStore()) return undefined
  const fixture = requireBudgetAlertDispatch()
  if (sql.includes('capture_original_notification_execution_origin')) return [{ captured: true }]
  if (sql.includes('security.check_serving_role') || sql.includes('security.check_runtime_catalogue')) {
    return [{ safe: true }]
  }
  if (sql.includes('current_database()')) {
    return [{ database: 'unit-fixture', database_oid: '1', backend_pid: '2', full_xid: '3' }]
  }
  if (sql.includes('set_config(')) return []
  if (sql.includes('security.verified_scope()') || sql.includes('security.require_team_scope()')) {
    const scope = requireAdmittedTeamScope()
    const authority = currentTeamAuthority()
    if (!authority || authority.scope !== scope || scope.organizationId !== fixture.organizationId
      || scope.teamId !== fixture.teamId) {
      throw new Error('The simulated budget-alert SQL scope differs from its original worker claim.')
    }
    return sql.includes('verified_scope') ? [{ valid: true }] : []
  }
  if (sql.includes('check_serving_role') || sql.includes('check_runtime_catalogue')) return [{ safe: true }]
  throw new Error(`Undeclared budget-alert unit SQL: ${sql}`)
}
