import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { AccountSlotSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { isRefreshSignInEnded } from './signed-in-scope.js'
import { hashRefreshToken } from './refresh-token-crypto.js'

const PREFIX = 'nessie-tenant-handoff-v1'
export const TENANT_HANDOFF_TTL_SECONDS = 60
const ProofSchema = z.object({
  accountSlot: AccountSlotSchema.nullable(),
  expiresAt: z.number().int().positive(),
  familyId: z.string().uuid(),
  sessionId: z.string().uuid(),
  targetOrigin: z.string().url(),
  tokenVersion: z.number().int().nonnegative(),
  userId: z.string().uuid(),
}).strict()
export type TenantSessionHandoff = z.infer<typeof ProofSchema>

const signature = (payload: string, secret: string): Buffer =>
  createHmac('sha256', secret).update(`${PREFIX}.${payload}`).digest()

/** A purpose-separated proof, never an access or refresh credential. */
export const issueTenantSessionHandoff = (
  input: Omit<TenantSessionHandoff, 'expiresAt'>,
  secret: string,
  now = Date.now(),
): string => {
  const proof = ProofSchema.parse({ ...input, expiresAt: Math.floor(now / 1000) + TENANT_HANDOFF_TTL_SECONDS })
  const payload = Buffer.from(JSON.stringify(proof)).toString('base64url')
  return `${payload}.${signature(payload, secret).toString('base64url')}`
}

export const verifyTenantSessionHandoff = (
  value: string,
  secret: string,
  targetOrigin: string,
  now = Date.now(),
): TenantSessionHandoff | null => {
  if (value.length > 2048) return null
  const [payload, signed, extra] = value.split('.')
  if (!payload || !signed || extra !== undefined) return null
  const actual = Buffer.from(signed, 'base64url')
  const expected = signature(payload, secret)
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null
  try {
    const parsed = ProofSchema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString()))
    if (!parsed.success || parsed.data.targetOrigin !== targetOrigin) return null
    if (parsed.data.expiresAt <= Math.floor(now / 1000)) return null
    return parsed.data
  } catch {
    return null
  }
}

/** Cookie possession and the current session remain authoritative at redemption. */
export const matchesLiveTenantHandoff = async (
  prisma: PrismaClient,
  proof: TenantSessionHandoff,
  rawToken: string,
  now = new Date(),
): Promise<boolean> => {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: { familyId: true, sessionId: true, userId: true },
  })
  if (!record || record.familyId !== proof.familyId || record.sessionId !== proof.sessionId
    || record.userId !== proof.userId) return false
  const user = await prisma.user.findUnique({ where: { id: proof.userId }, select: { tokenVersion: true } })
  if (!user || user.tokenVersion !== proof.tokenVersion) return false
  return !await isRefreshSignInEnded(prisma, rawToken, now)
}
