import { AsyncLocalStorage } from 'node:async_hooks'

import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import { withoutTeamAuthority, type QueueHandler, type QueueHandlerContext } from '@nessie/runtime'

export type FreshClaimAuthority = {
  runWithFreshClaimAuthority<T>(body: () => Promise<T>): Promise<T>
}

type ClaimFrame = Readonly<FreshClaimAuthority> & { active: boolean }
type TransactionFrame = { claim: ClaimFrame; active: boolean }
const claims = new AsyncLocalStorage<ClaimFrame>()
const transactions = new AsyncLocalStorage<TransactionFrame>()

const requireClaim = (): ClaimFrame => {
  const frame = claims.getStore()
  if (!frame?.active) throw new TeamScopeError('An active worker claim is required.')
  return frame
}

/** The runtime hook owns verification; workers cannot supply a different target tuple. */
const hasFreshAuthority = (context: QueueHandlerContext): context is QueueHandlerContext & FreshClaimAuthority =>
  'runWithFreshClaimAuthority' in context && typeof context.runWithFreshClaimAuthority === 'function'

export const withWorkerClaim = async <T>(authority: FreshClaimAuthority, body: () => Promise<T>): Promise<T> => {
  if (claims.getStore()) throw new TeamScopeError('Worker claims cannot be nested or replaced.')
  const frame: ClaimFrame = {
    active: true,
    runWithFreshClaimAuthority: (work) => authority.runWithFreshClaimAuthority(work),
  }
  try { return await claims.run(frame, body) } finally { frame.active = false }
}

export const bindWorkerHandler = (handler: QueueHandler): QueueHandler => async (job, context) => {
  if (!hasFreshAuthority(context)) throw new TeamScopeError('The queue did not provide current claim authority.')
  await withWorkerClaim(context, () => handler(job, context))
}

/** Every new operation rechecks the original receipt, authorizer and source fence. */
export const runWithFreshWorkerClaim = async <T>(body: () => Promise<T>): Promise<T> => {
  const frame = requireClaim()
  const transaction = transactions.getStore()
  if (transaction) {
    if (!transaction.active || transaction.claim !== frame) {
      throw new TeamScopeError('The worker transaction has ended.')
    }
    requireAdmittedTeamScope()
    return body()
  }
  return withoutTeamAuthority(() => frame.runWithFreshClaimAuthority(async () => {
    if (!frame.active) throw new TeamScopeError('The worker claim has ended.')
    return body()
  }))
}

/** A callback transaction retains the one freshly admitted, pinned client. */
export const inWorkerContentTransaction = async <T>(body: () => Promise<T>): Promise<T> => {
  const frame = requireClaim()
  requireAdmittedTeamScope()
  const transaction: TransactionFrame = { claim: frame, active: true }
  try { return await transactions.run(transaction, body) } finally { transaction.active = false }
}

export const assertOutsideWorkerTransaction = (): void => {
  if (transactions.getStore()) throw new TeamScopeError('Network work cannot run in a worker content transaction.')
}

/** A prepared continuation cannot borrow another job's current claim or transaction. */
export const captureWorkerClaimGuard = (): (() => void) => {
  const frame = requireClaim()
  const transaction = transactions.getStore()
  return () => {
    if (!frame.active || transaction?.active === false || claims.getStore() !== frame
      || transactions.getStore() !== transaction) {
      throw new TeamScopeError('A worker continuation cannot leave its originating claim or transaction.')
    }
  }
}

export const captureWorkerClaimOperation = (): FreshClaimAuthority['runWithFreshClaimAuthority'] => {
  const assertOriginal = captureWorkerClaimGuard()
  return async (body) => { assertOriginal(); return runWithFreshWorkerClaim(body) }
}

/** Retain the original job at both provider submission and private output. */
export const captureWorkerExternalOperation = (): FreshClaimAuthority['runWithFreshClaimAuthority'] => {
  assertOutsideWorkerTransaction()
  const operation = captureWorkerClaimOperation()
  return async (body) => {
    assertOutsideWorkerTransaction()
    const result = await operation(body)
    return operation(async () => result)
  }
}

/** Provider submission and private output are separate authority boundaries. */
export const runWorkerExternalOperation = <T>(body: () => Promise<T>): Promise<T> =>
  captureWorkerExternalOperation()(body)

/** Queries are lazy and cannot escape a finished claim or callback transaction. */
export const lazyWorkerClaimOperation = <T>(body: () => Promise<T>): Promise<T> => {
  const assertOriginal = captureWorkerClaimGuard()
  let execution: Promise<T> | undefined
  const execute = (): Promise<T> => {
    assertOriginal()
    return execution ??= runWithFreshWorkerClaim(body)
  }
  return {
    [Symbol.toStringTag]: 'Promise',
    then: (fulfilled, rejected) => Promise.resolve().then(execute).then(fulfilled, rejected),
    catch: (rejected) => Promise.resolve().then(execute).catch(rejected),
    finally: (finallyCallback) => Promise.resolve().then(execute).finally(finallyCallback),
  }
}
