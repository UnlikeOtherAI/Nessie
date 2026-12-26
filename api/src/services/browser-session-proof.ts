import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { AccountSlotSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { isRefreshSignInEnded } from './signed-in-scope.js'
import { hashRefreshToken } from './refresh-token-crypto.js'

export const BrowserSessionBindingSchema = z.object({
  accountSlot: AccountSlotSchema.nullable(),
  familyId: z.string().uuid(), sessionId: z.string().uuid(), userId: z.string().uuid(),
  tokenVersion: z.number().int().nonnegative(),
})
export type BrowserSessionBinding = z.infer<typeof BrowserSessionBindingSchema>

const signature = (payload: string, purpose: string, secret: string): Buffer =>
  createHmac('sha256', secret).update(`${purpose}.${payload}`).digest()

export const signBrowserSessionProof = (value: unknown, purpose: string, secret: string): string => {
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${payload}.${signature(payload, purpose, secret).toString('base64url')}`
}

export const readBrowserSessionProof = (value: string, purpose: string, secret: string): unknown => {
  if (value.length > 8192) return null
  const [payload, signed, extra] = value.split('.')
  if (!payload || !signed || extra !== undefined) return null
  const actual = Buffer.from(signed, 'base64url')
  const expected = signature(payload, purpose, secret)
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString()) } catch { return null }
}

/** The slot's current cookie may rotate; its original family, person and epoch may not. */
export const matchesLiveBrowserSession = async (
  prisma: PrismaClient, proof: BrowserSessionBinding, rawToken: string, now = new Date(),
): Promise<boolean> => {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: { familyId: true, frameSession: true, sessionId: true, userId: true },
  })
  if (!record || record.frameSession || record.familyId !== proof.familyId || record.sessionId !== proof.sessionId
    || record.userId !== proof.userId) return false
  const user = await prisma.user.findUnique({ where: { id: proof.userId }, select: { tokenVersion: true } })
  if (!user || user.tokenVersion !== proof.tokenVersion) return false
  return !await isRefreshSignInEnded(prisma, rawToken, now)
}
