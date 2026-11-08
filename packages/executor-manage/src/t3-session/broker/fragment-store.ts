import type { ExecutorT3Relay, Prisma } from '@prisma/client'
import { T3FiniteFragmentSchema, t3FiniteFragmentBytes, isRetainedT3LaneOperation, T3_FINITE_FRAGMENT_LIMITS,
  type T3FiniteFragment, type T3LaneFrame, type ExecutorT3LaneOperation } from '@nessie/schemas/t3-session'
import { decryptExecutorCommandJson, encryptExecutorCommandJson } from '../../executor-command-codec.js'
import type { T3BrokerDeps } from './exchange.js'
import { object, requireT3 } from './validation.js'

export type T3FiniteTransfer = Pick<T3FiniteFragment, 'version' | 'digest' | 'totalBytes' | 'count'>
  & { nextIndex: number }

export function validateT3FiniteFragment(raw: unknown, ordinal: number, final: boolean) {
  const fragment = T3FiniteFragmentSchema.parse(raw)
  const bytes = Buffer.from(fragment.data, 'base64')
  requireT3(bytes.toString('base64') === fragment.data && bytes.length === t3FiniteFragmentBytes(fragment)
    && ordinal === fragment.index && final === (fragment.index === fragment.count - 1), 'T3_FRAGMENT_GEOMETRY')
  return { fragment, bytes }
}

export function readT3FiniteTransfer(spool: Record<string, unknown>): T3FiniteTransfer | undefined {
  if (spool.finiteTransfer === undefined) return undefined
  const raw = object(spool.finiteTransfer, ['version', 'digest', 'totalBytes', 'count', 'nextIndex'])
  requireT3(raw.version === 1 && typeof raw.digest === 'string' && /^sha256:[a-f0-9]{64}$/u.test(raw.digest)
    && typeof raw.totalBytes === 'number' && Number.isSafeInteger(raw.totalBytes)
    && raw.totalBytes > 0 && raw.totalBytes <= T3_FINITE_FRAGMENT_LIMITS.totalBytes
    && typeof raw.count === 'number' && Number.isSafeInteger(raw.count) && raw.count >= 2
    && raw.count === Math.ceil(raw.totalBytes / T3_FINITE_FRAGMENT_LIMITS.bytes)
    && typeof raw.nextIndex === 'number' && Number.isSafeInteger(raw.nextIndex)
    && raw.nextIndex >= 1 && raw.nextIndex <= raw.count,
  'T3_FRAGMENT_METADATA')
  return { version: 1, digest: raw.digest, totalBytes: raw.totalBytes, count: raw.count, nextIndex: raw.nextIndex }
}

export function requireT3SameFiniteTransfer(transfer: T3FiniteTransfer, fragment: T3FiniteFragment) {
  requireT3(transfer.version === fragment.version && transfer.digest === fragment.digest
    && transfer.totalBytes === fragment.totalBytes && transfer.count === fragment.count, 'T3_FRAGMENT_METADATA')
}

/** One encrypted pending frame and a small immutable transfer descriptor inside
 * the existing request spool. No second transcript or fragment table is created.
 */
export async function storeT3FiniteFragment(tx: Prisma.TransactionClient,
  deps: Pick<T3BrokerDeps, 'encryptionKeyRing'>, row: ExecutorT3Relay,
  request: ExecutorT3LaneOperation, frame: T3LaneFrame) {
  requireT3(!row.stream && !row.commandId && isRetainedT3LaneOperation(request)
    && frame.reply === undefined && frame.fragment && row.requestCiphertext, 'T3_FRAGMENT_OPERATION_UNBOUND')
  const { fragment } = validateT3FiniteFragment(frame.fragment, frame.ordinal, frame.final)
  const spool = object(decryptExecutorCommandJson(deps.encryptionKeyRing, row.requestCiphertext),
    ['request', 'catalogLeases', 'finiteTransfer'])
  const transfer = readT3FiniteTransfer(spool)
  if (transfer) {
    requireT3SameFiniteTransfer(transfer, fragment)
    requireT3(transfer.nextIndex === fragment.index, 'T3_FRAGMENT_ORDINAL')
  } else requireT3(fragment.index === 0 && row.responseOrdinal === -1, 'T3_FRAGMENT_ORDINAL')
  const finiteTransfer: T3FiniteTransfer = { version: 1, digest: fragment.digest,
    totalBytes: fragment.totalBytes, count: fragment.count, nextIndex: fragment.index + 1 }
  await tx.executorT3Relay.update({ where: { executorId_environmentId_correlationId: {
    executorId: row.executorId, environmentId: row.environmentId, correlationId: row.correlationId } },
  data: { requestCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { ...spool, finiteTransfer }) } })
  return { reply: null, fragment, final: frame.final }
}
