import { randomBytes } from 'node:crypto'

import { createAuthControlAdmitter, getAuthControl, TeamScopeError } from '@nessie/db'
import { createTeamSessionAdmitter, encryptWithKeyRing, freshTeamAuthority, TeamAdmissionError,
  toEncryptionKeyRing, withTeamAuthority, withoutTeamAuthority,
  type EncryptionKeyRingInput, type TeamAdmission, type TeamAdmissionDependencies } from '@nessie/runtime'
import type { SessionClientType } from '@nessie/schemas'
import { z } from 'zod'

import { deriveRefreshTokenSuccessor, hashRefreshToken } from './refresh-token-crypto.js'

type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>
const receiptSchema = z.object({ receiptId: z.string().uuid(), receiptFence: z.string().regex(/^[0-9a-f]{64}$/),
  expiresAt: z.number().int() }).strict()
const issuedSchema = z.object({ expiresAt: z.number().int() }).strict()
const consumedSchema = z.object({ expiresAt: z.number().int(), replayed: z.boolean(),
  successorDepth: z.number().int().min(1).max(32) }).strict()
type Receipt = z.infer<typeof receiptSchema>
const refused = (): never => {
  throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original refresh session is no longer active.')
}

/** Only the original, independently admitted human session may issue its own relying-party family. */
export const issueAdmittedRefreshCookie = async (input: {
  ttlSeconds: number
  userAgent?: string | null
  clientType?: SessionClientType | null
  encryption?: EncryptionKeyRingInput
  uoa?: { configUrl: string; refreshToken: string; expiresAt: Date }
}): Promise<{ rawToken: string; expiresAt: Date }> => {
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'human_session' || original.scope.principalKind !== 'user'
    || original.control.kind !== 'interactive_session' || !Number.isSafeInteger(input.ttlSeconds)
    || input.ttlSeconds <= 0 || Boolean(original.uoaIdentity) !== Boolean(input.uoa)
    || (input.uoa && !input.encryption)) refused()
  const rawToken = randomBytes(32).toString('base64url')
  const encrypted = input.uoa ? encryptWithKeyRing(toEncryptionKeyRing(input.encryption!),
    'uoa.refresh', input.uoa.refreshToken) : null
  const current = await freshTeamAuthority()
  const result = issuedSchema.parse(await getAuthControl().rotateRefreshFamily(current.control, {
    purpose: 'issue_cookie', tokenHash: hashRefreshToken(rawToken),
    expiresAt: new Date(Date.now() + input.ttlSeconds * 1000).toISOString(),
    userAgent: (input.userAgent ?? '').slice(0, 512), clientType: input.clientType ?? null,
    ...(input.uoa && encrypted ? { uoaEncrypted: {
      hash: hashRefreshToken(input.uoa.refreshToken), ciphertext: encrypted.ciphertext,
      iv: encrypted.iv, authTag: encrypted.authTag,
      expiresAt: input.uoa.expiresAt.toISOString(), configUrl: input.uoa.configUrl,
    } } : {}),
  }))
  await freshTeamAuthority()
  if (result.expiresAt <= Date.now()) refused()
  return { rawToken, expiresAt: new Date(result.expiresAt) }
}

export type RefreshCookieAdmission = Readonly<{
  authority: TeamAdmission
  prepare: () => Promise<void>
  consume: () => Promise<{ rawToken: string; expiresAt: Date; replayed: boolean }>
}>

/**
 * The closure retains one presented cookie and its own bounded prepare/consumed
 * receipt. No request field can supply that receipt, a family, SID or Team.
 */
export const createRefreshCookieTeamAdmission = (authSecret: string, deps: Dependencies = {}) =>
  async (rawToken: string): Promise<RefreshCookieAdmission> => withoutTeamAuthority(async () => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(rawToken)) refused()
    const tokenHash = hashRefreshToken(rawToken)
    let receipt: Receipt | undefined
    const probes = createAuthControlAdmitter({ verify: async (proof) => {
      if (proof !== rawToken) refused()
      return { kind: 'credential_bearer', issuerId: 'nessie.refresh.bearer.v1',
        evidenceDigest: tokenHash, expiresAt: Date.now() + 30_000 }
    } })
    const admit = createTeamSessionAdmitter<string>({ ...deps, resolveAuthority: async (proof) => {
      const cap = await probes.admit(proof)
      return getAuthControl().inspectCredential(cap, { purpose: 'admit_refresh_cookie', tokenHash,
        ...(receipt ? { receiptId: receipt.receiptId, receiptFence: receipt.receiptFence } : {}),
      })
    } })
    const authority = await admit.authorize(rawToken)
    const original = authority.scope
    const currentControl = async () => {
      const current = await authority.refresh()
      if (current.scope.authorityKind !== 'human_session' || current.control.kind !== 'interactive_session'
        || current.scope.authorityRef !== original.authorityRef
        || current.scope.authorityFence !== original.authorityFence
        || current.scope.principalId !== original.principalId
        || current.scope.organizationId !== original.organizationId
        || current.scope.teamId !== original.teamId || current.control.evidenceDigest !== tokenHash) refused()
      return current.control
    }
    return Object.freeze({
      authority,
      prepare: () => withTeamAuthority(authority, async () => {
        if (receipt) throw new TeamScopeError('The original cookie receipt is already prepared.')
        const next = receiptSchema.parse(await getAuthControl().rotateRefreshFamily(await currentControl(),
          { purpose: 'prepare_cookie_rotation', tokenHash }))
        if (next.expiresAt <= Date.now() || next.expiresAt > Date.now() + 20_000) refused()
        receipt = Object.freeze(next)
        await authority.refresh()
      }),
      consume: () => withTeamAuthority(authority, async () => {
        const retainedReceipt = receipt
        if (!retainedReceipt || retainedReceipt.expiresAt <= Date.now()) return refused()
        let successor = deriveRefreshTokenSuccessor(rawToken, authSecret)
        const result = consumedSchema.parse(await getAuthControl().rotateRefreshFamily(await currentControl(), {
          purpose: 'consume_cookie_rotation', receiptId: retainedReceipt.receiptId,
          receiptFence: retainedReceipt.receiptFence,
          successorHash: hashRefreshToken(successor),
        }))
        await authority.refresh()
        if (result.expiresAt <= Date.now()) refused()
        for (let depth = 1; depth < result.successorDepth; depth += 1) {
          successor = deriveRefreshTokenSuccessor(successor, authSecret)
        }
        return { rawToken: successor, expiresAt: new Date(result.expiresAt), replayed: result.replayed }
      }),
    })
  })
