import type { TeamDatabaseFailureCode } from '@nessie/schemas'

const UNREACHABLE = new Set([
  // Postgres: cannot connect now, connection failures.
  '57P03', '08000', '08001', '08003', '08004', '08006',
  // Node sockets.
  'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'EPIPE',
])

/** Why creating a team's database failed, from the error's code alone; never from its text. */
export const classifyTeamDatabaseFailure = (error: unknown): TeamDatabaseFailureCode => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  if (typeof code !== 'string') return 'unknown'
  // insufficient_privilege, invalid_authorization_specification, invalid_password.
  if (code === '42501' || code === '28000' || code === '28P01') return 'permission'
  // Insufficient resources: too many connections, disk full, out of memory.
  if (code.startsWith('53')) return 'capacity'
  if (UNREACHABLE.has(code)) return 'server_unreachable'
  return 'unknown'
}

/** Postgres's `lock_not_available`: a lock wait ran past `lock_timeout`. */
export const isLockTimeout = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '55P03'

/** A connection-level failure: the connection must be closed, not reused. */
export const isConnectionFailure = (error: unknown): boolean => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' && (UNREACHABLE.has(code) || code.startsWith('57P'))
}
