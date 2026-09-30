import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { currentTeamAuthority, freshTeamAuthority, type TeamAdmission } from '@nessie/runtime'

/** Package-private encrypted pointer; no owner, scope or signing proof is accepted. */
export type McpEncryptedPointer = Readonly<{ ref: string; ciphertext: string; iv: string; authTag: string }>
declare const originalRefresh: unique symbol
export type McpRefreshLease = Readonly<{ [originalRefresh]: true }>
type CapturedLease = {
  prisma: PrismaClient
  original: TeamAdmission
  pointer: McpEncryptedPointer
  fence: string
  active: boolean
}
const leases = new WeakMap<object, CapturedLease>()
const refused = (): never => { throw new TeamScopeError('The original MCP credential refresh is no longer active.') }
const captured = (lease: McpRefreshLease): CapturedLease => {
  const state = lease && leases.get(lease)
  if (!state?.active || currentTeamAuthority() !== state.original) return refused()
  return state
}
const freshOriginal = async (state: CapturedLease): Promise<void> => {
  if (currentTeamAuthority() !== state.original) refused()
  try { await freshTeamAuthority() } catch { return refused() }
}
const pointerPredicate = (pointer: McpEncryptedPointer): Prisma.Sql => Prisma.sql`
 ref=${pointer.ref} AND ciphertext=${pointer.ciphertext} AND iv=${pointer.iv} AND auth_tag=${pointer.authTag}`

/** Short CAS only. Both the original source and the exact RLS-visible pointer are retained privately. */
export const claimMcpRefreshLease = async (
  prisma: PrismaClient,
  pointer: McpEncryptedPointer,
): Promise<McpRefreshLease> => {
  const original = currentTeamAuthority()
  if (!original) return refused()
  await freshTeamAuthority()
  const fence = randomUUID()
  const rows = await prisma.$queryRaw<{ ref: string }[]>(Prisma.sql`
   UPDATE mcp_oauth_secret SET refresh_fence=${fence}::uuid,refresh_expires_at=NULL
   WHERE ${pointerPredicate(pointer)}
    AND (refresh_fence IS NULL OR refresh_expires_at<=clock_timestamp()) RETURNING ref`)
  if (rows.length !== 1) return refused()
  const lease = Object.freeze({}) as McpRefreshLease
  const state: CapturedLease = { prisma, original, pointer: Object.freeze({ ...pointer }), fence, active: true }
  leases.set(lease, state)
  try { await freshOriginal(state) } catch (error) {
    await releaseMcpRefreshLease(lease).catch(() => undefined)
    throw error
  }
  return lease
}

/** Every provider, DNS, retained-byte and final writer boundary calls this exact original check. */
export const recheckMcpRefreshLease = async (lease: McpRefreshLease): Promise<void> => {
  const state = captured(lease)
  await freshOriginal(state)
  const rows = await state.prisma.$queryRaw<{ ref: string }[]>(Prisma.sql`
   SELECT ref FROM mcp_oauth_secret WHERE ${pointerPredicate(state.pointer)}
    AND refresh_fence=${state.fence}::uuid AND refresh_expires_at>clock_timestamp()`)
  if (rows.length !== 1) return refused()
  await freshOriginal(state)
}

/** A changed pointer, expired fence or successor lease refuses; no latest-row retry exists. */
export const completeMcpRefreshLease = async (
  lease: McpRefreshLease,
  encrypted: Readonly<{ ciphertext: string; iv: string; authTag: string }>,
): Promise<void> => {
  const state = captured(lease)
  await recheckMcpRefreshLease(lease)
  const rows = await state.prisma.$queryRaw<{ ref: string }[]>(Prisma.sql`
   UPDATE mcp_oauth_secret SET ciphertext=${encrypted.ciphertext},iv=${encrypted.iv},auth_tag=${encrypted.authTag},
    refresh_fence=NULL,refresh_expires_at=NULL,updated_at=clock_timestamp()
   WHERE ${pointerPredicate(state.pointer)} AND refresh_fence=${state.fence}::uuid
    AND refresh_expires_at>clock_timestamp() RETURNING ref`)
  if (rows.length !== 1) return refused()
  state.active = false
  await freshOriginal(state)
  const installed = { ref: state.pointer.ref, ...encrypted }
  await recheckMcpEncryptedPointer(state.prisma, installed, state.original)
}

/** Best-effort release is fenced to the original pointer; it cannot clear a successor. */
export const releaseMcpRefreshLease = async (lease: McpRefreshLease): Promise<void> => {
  const state = captured(lease)
  try {
    await freshOriginal(state)
    await state.prisma.$executeRaw(Prisma.sql`
     UPDATE mcp_oauth_secret SET refresh_fence=NULL,refresh_expires_at=NULL
     WHERE ${pointerPredicate(state.pointer)} AND refresh_fence=${state.fence}::uuid`)
    await freshOriginal(state)
  } finally { state.active = false }
}

/** Ordinary credential reads also refuse a replaced encrypted pointer across a retained await. */
export const recheckMcpEncryptedPointer = async (
  prisma: PrismaClient,
  pointer: McpEncryptedPointer,
  original: TeamAdmission,
): Promise<void> => {
  if (currentTeamAuthority() !== original) return refused()
  await freshTeamAuthority()
  const rows = await prisma.$queryRaw<{ ref: string }[]>(Prisma.sql`
   SELECT ref FROM mcp_oauth_secret WHERE ${pointerPredicate(pointer)}`)
  if (rows.length !== 1) return refused()
  await freshTeamAuthority()
}
