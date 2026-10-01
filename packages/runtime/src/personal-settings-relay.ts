import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'

import { assertExplicitAdmittedTeamTransaction, createAuthControlAdmitter, getAuthControl, getPrismaClient,
  materializeNotificationIntentInTransaction,
  TeamScopeError, type AdmittedAuthControl, type AdmittedTeamScope } from '@nessie/db'
import type { UserPreferences } from '@nessie/schemas'
import { z } from 'zod'

import { decryptWithKeyRing, encryptWithKeyRing, type EncryptionKeyRing } from './secret-crypto.js'
import { currentTeamAuthority, freshTeamAuthority,
  withoutTeamAuthority, withTeamAuthority } from './team-authority-context.js'
import { createTeamSessionAdmitter, recheckOriginalUoaMembership, type TeamAdmission } from './team-admission.js'
import { readUoaOrgMe } from './uoa-org-me.js'
import type { UoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import type { UoaOrgRequestDeps } from './uoa-org-request.js'
import { assertVerifiedUoaSessionSuccessor, parsePersonalPreferencesPatch, readOrUpdateUoaPersonalSettings,
  renewOriginalUoaSession } from './uoa-relying-session.js'
import { readOriginalLocalNotificationRecipient } from './local-notification-recipient.js'

const receiptSchema = z.object({ id: z.string().uuid(), fence: z.string().regex(/^[0-9a-f]{64}$/),
  expiresAt: z.number().int().positive(), familyId: z.string().uuid(), familyGeneration: z.number().int().nonnegative(),
  predecessorHash: z.string().regex(/^[0-9a-f]{64}$/), userId: z.string().uuid(), sessionId: z.string().uuid(),
  scopeGeneration: z.string().regex(/^\d+$/), organizationId: z.string().uuid(), teamId: z.string().uuid(),
  configUrl: z.string().url(), identity: z.object({ subject: z.string().min(1).max(200),
    organizationId: z.string().min(1).max(200), teamId: z.string().min(1).max(200),
    tokenVersion: z.number().int().nonnegative(),
  }).strict(), encrypted: z.object({ ciphertext: z.string().min(1).max(65536),
    iv: z.string().regex(/^[0-9a-f]{24}$/), authTag: z.string().regex(/^[0-9a-f]{32}$/),
  }).strict(),
}).strict()
export type CurrentPersonalSettings = Readonly<{
  profile: Readonly<{ email: string; displayName: string }>
  preferences: UserPreferences
}>
export type CurrentTeamNotificationRecipient = Readonly<{
  preferences: UserPreferences
  scope: AdmittedTeamScope
  authority: AdmittedAuthControl
}>
type FamilyUse = Readonly<{ kind: 'uoa' | 'local'; id: string; fence: string }>
type OriginalRecipient = Readonly<{ author: TeamAdmission; recipient: TeamAdmission; familyUse: FamilyUse }>
const originalRecipients = new WeakMap<CurrentTeamNotificationRecipient, OriginalRecipient>()
const recipientCallbacks = new AsyncLocalStorage<{
  admission: TeamAdmission; author: TeamAdmission; active: boolean;
  familyUse: FamilyUse;
  organizationRole: string | null; teamRole: string | null;
  producerCaptured?: boolean;
}>()

/** Zero-input provenance check; no admission, tuple or callback marker escapes. */
export const assertCurrentTeamNotificationRecipient = (): void => {
  const frame = recipientCallbacks.getStore()
  if (!frame?.active || frame.admission !== currentTeamAuthority()) {
    throw new TeamScopeError('An active original registered recipient callback is required.')
  }
}

/** The retained original receipt can authorize an effect only in its explicit recipient transaction. */
export const consumeOriginalNotificationProducer = async (): Promise<void> => {
  assertCurrentTeamNotificationRecipient()
  assertExplicitAdmittedTeamTransaction()
  const frame = recipientCallbacks.getStore()!
  const rows = await (frame.familyUse.kind === 'local' ? getPrismaClient().$queryRaw<Array<{ admitted: boolean }>>`
    SELECT security.capture_local_notification_commit(
      ${frame.familyUse.id}::uuid, ${frame.familyUse.fence}::text) AS admitted
  ` : getPrismaClient().$queryRaw<Array<{ admitted: boolean }>>`
    SELECT security.capture_original_notification_commit(
      ${frame.familyUse.id}::uuid, ${frame.familyUse.fence}::text) AS admitted
  `).catch(() => { throw new TeamScopeError('The original notification effect was refused.') })
  if (rows.length !== 1 || rows[0]!.admitted !== true) {
    throw new TeamScopeError('The original notification effect was refused.')
  }
  assertCurrentTeamNotificationRecipient()
  assertExplicitAdmittedTeamTransaction()
  frame.producerCaptured = true
}

/** Only the sealed registered callback can materialize its exact originally queued native intent. */
export const materializeOriginalNotificationIntent = async (): Promise<Readonly<{
  materialized: true; alertId: string
}>> => {
  assertCurrentTeamNotificationRecipient()
  assertExplicitAdmittedTeamTransaction()
  await consumeOriginalNotificationProducer()
  const frame = recipientCallbacks.getStore()!
  const result = z.object({ materialized: z.literal(true), alertId: z.string().uuid() }).strict().parse(
    await materializeNotificationIntentInTransaction(frame.admission.control, {
      receiptKind: frame.familyUse.kind, receiptId: frame.familyUse.id, receiptFence: frame.familyUse.fence,
    }),
  )
  await recheckCurrentTeamNotificationRecipient()
  return Object.freeze(result)
}

/** Fixed notification work rechecks both originals before committing, without exporting either proof. */
export const recheckCurrentTeamNotificationRecipient = async (): Promise<void> => {
  assertCurrentTeamNotificationRecipient()
  const frame = recipientCallbacks.getStore()!
  let occupied = false
  try { assertExplicitAdmittedTeamTransaction(); occupied = true } catch (error) {
    if (!(error instanceof TeamScopeError)) throw error
  }
  if (occupied && frame.producerCaptured) {
    // Native source rows are already locked by this transaction. Renewing a
    // job on another control connection would wait on our own lock. Recheck
    // captured UOA memberships without admitting a new source, then recheck
    // the original native pins on this same occupied connection.
    await consumeOriginalNotificationProducer()
    if (frame.familyUse.kind === 'uoa') await withoutTeamAuthority(async () => {
      await recheckOriginalUoaMembership(frame.author)
      await recheckOriginalUoaMembership(frame.admission)
    })
    await consumeOriginalNotificationProducer()
    return
  }
  await withoutTeamAuthority(() => withTeamAuthority(frame.author, freshTeamAuthority))
  const current = await freshTeamAuthority()
  if (current.organizationRole !== frame.organizationRole || current.teamRole !== frame.teamRole) {
    throw new TeamScopeError('The original recipient role changed during notification work.')
  }
  assertCurrentTeamNotificationRecipient()
}

/** Only the registered projection may enter its independently admitted recipient's content frame. */
export const runWithCurrentTeamNotificationRecipient = async <T>(
  projection: CurrentTeamNotificationRecipient,
  body: (current: CurrentTeamNotificationRecipient) => Promise<T>,
): Promise<T> => {
  const retained = originalRecipients.get(projection)
  const active = currentTeamAuthority()
  if (!retained || !active) throw new TeamScopeError('An original registered notification recipient is required.')
  try {
    const a = retained.author.scope, b = active.scope
    if (a.organizationId !== b.organizationId || a.teamId !== b.teamId
      || a.principalKind !== b.principalKind || a.principalId !== b.principalId
      || a.authorityKind !== b.authorityKind || a.authorityRef !== b.authorityRef
      || a.authorityFence !== b.authorityFence || a.subjectVersion !== b.subjectVersion
      || a.externalOrganizationId !== b.externalOrganizationId || a.externalTeamId !== b.externalTeamId) {
      throw new TeamScopeError('Another author cannot adopt the original notification recipient.')
    }
    await withoutTeamAuthority(() => withTeamAuthority(retained.author, freshTeamAuthority))
    await freshTeamAuthority()
    const recipient = await withoutTeamAuthority(() => withTeamAuthority(retained.recipient, freshTeamAuthority))
    const result = await withoutTeamAuthority(() => withTeamAuthority(recipient, async () => {
      const current = await freshTeamAuthority()
      if (current.organizationRole !== retained.recipient.organizationRole
        || current.teamRole !== retained.recipient.teamRole) {
        throw new TeamScopeError('The original recipient role changed before notification work.')
      }
      const frame = { admission: recipient, author: retained.author, active: true, familyUse: retained.familyUse,
        organizationRole: retained.recipient.organizationRole, teamRole: retained.recipient.teamRole }
      try {
        return await recipientCallbacks.run(frame, async () => {
          const value = await body(Object.freeze({ preferences: projection.preferences,
            scope: current.scope, authority: current.control }))
          await recheckCurrentTeamNotificationRecipient()
          return value
        })
      } finally { frame.active = false }
    }))
    await withoutTeamAuthority(() => withTeamAuthority(retained.author, freshTeamAuthority))
    await freshTeamAuthority()
    return result
  } catch (error) {
    originalRecipients.delete(projection)
    throw error
  }
}
type PersonalSettingsRelay = Readonly<{
  readCurrentPersonalSettings: () => Promise<CurrentPersonalSettings>
  updateCurrentPersonalPreferences: (patch: Record<string, unknown>) => Promise<UserPreferences>
  readCurrentTeamNotificationPreferences: (userId: string) => Promise<UserPreferences | null>
  readCurrentTeamNotificationRecipient: (userId: string) => Promise<CurrentTeamNotificationRecipient | null>
}>

/** Startup supplies the real deployment key ring; request bodies cannot select a user, key or issuer. */
export const createPersonalSettingsRelay = (input: {
  keyRing: EncryptionKeyRing
  settings: UoaDelegatedIdentitySettings | null
  deps?: UoaOrgRequestDeps
}): PersonalSettingsRelay => {
  const auth = getAuthControl()
  const settings = input.settings
  const admitRecipient = async (
    receipt: z.infer<typeof receiptSchema>, originalAuthor: TeamAdmission,
  ): Promise<TeamAdmission> => {
    const proof = Object.freeze({ id: receipt.id, fence: receipt.fence })
    const admitter = createTeamSessionAdmitter<typeof proof>({
      ...input.deps, settings, uoaConfigured: true,
      resolveAuthority: async (originalProof) => {
        if (originalProof !== proof) throw new TeamScopeError('The original recipient receipt is required.')
        const current = await withoutTeamAuthority(() => withTeamAuthority(originalAuthor, freshTeamAuthority))
        return auth.beginPurposeCapability(current.control, { purpose: 'admit_push_recipient',
          receiptId: proof.id, receiptFence: proof.fence,
        })
      },
    })
    const recipient = await admitter.authorize(proof)
    if (recipient.scope.principalId !== receipt.userId || recipient.scope.authorityRef !== receipt.sessionId
      || recipient.scope.authorityFence !== receipt.scopeGeneration
      || recipient.scope.organizationId !== receipt.organizationId
      || recipient.scope.teamId !== receipt.teamId) throw new TeamScopeError('The original recipient binding changed.')
    return recipient
  }
  const relay = async (recipient?: string, patch?: UserPreferences, includeRecipient = false): Promise<
    (CurrentPersonalSettings & { recipientAuthority?: TeamAdmission;
      recipientFamilyUse?: FamilyUse }) | null
  > => {
    const original = await freshTeamAuthority()
    const purpose = recipient === undefined ? 'own_uoa_personal_settings' : 'push_recipient_personal_settings'
    if (!settings || !original.uoaIdentity || original.scope.principalKind !== 'user') {
      throw new TeamScopeError('The original own UnlikeOtherAI session is required.')
    }
    if (recipient !== undefined && original.scope.authorityKind === 'job_claim') {
      const captured = await withoutTeamAuthority(() => withTeamAuthority(original, async () =>
        await getPrismaClient().$queryRaw<Array<{ captured: boolean }>>`
        SELECT security.capture_original_notification_execution_origin() AS captured
      `))
      if (captured.length !== 1 || captured[0]!.captured !== true) {
        throw new TeamScopeError('The original notification parents could not be retained.')
      }
    }
    const raw = await auth.beginPurposeCapability(original.control, { purpose,
      ...(recipient === undefined ? {} : { userId: z.string().uuid().parse(recipient) }),
    })
    if (raw === null) return null
    const receipt = receiptSchema.parse(raw)
    if (receipt.organizationId !== original.scope.organizationId || receipt.teamId !== original.scope.teamId
      || (recipient === undefined ? receipt.userId !== original.scope.principalId : receipt.userId !== recipient)
      || receipt.expiresAt <= Date.now()) throw new TeamScopeError('The original family binding changed.')
    const opened = decryptWithKeyRing(input.keyRing, 'uoa.refresh', receipt.encrypted)
    if (createHash('sha256').update(opened.plaintext).digest('hex') !== receipt.predecessorHash) {
      throw new TeamScopeError('The original encrypted family is unavailable.')
    }
    const successor = await renewOriginalUoaSession(settings, { configUrl: receipt.configUrl,
      identity: receipt.identity, refreshToken: opened.plaintext,
    }, input.deps)
    // The recipient is checked with that recipient's issuer-verified identity.
    // The author's original proof is independently refreshed before the receipt is consumed.
    const [fresh, live] = await Promise.all([
      freshTeamAuthority(), readUoaOrgMe(settings, successor.identity, input.deps),
    ])
    const membership = z.object({ org: z.object({ org_id: z.string(), teams: z.array(z.string()) }).passthrough(),
    }).passthrough().parse(live)
    if (membership.org.org_id !== successor.identity.organizationId
      || !membership.org.teams.includes(successor.identity.teamId) || receipt.expiresAt <= Date.now()) {
      throw new TeamScopeError('The original recipient is no longer a member of this team.')
    }
    const encrypted = encryptWithKeyRing(input.keyRing, 'uoa.refresh', successor.refreshToken)
    const successorHash = createHash('sha256').update(successor.refreshToken).digest('hex')
    const controls = createAuthControlAdmitter({ verify: async (proof) => {
      if (proof !== successor) throw new TeamScopeError('An issuer-verified original successor is required.')
      assertVerifiedUoaSessionSuccessor(successor)
      const current = await freshTeamAuthority()
      if (current.scope.authorityRef !== fresh.scope.authorityRef
        || current.scope.authorityFence !== fresh.scope.authorityFence) throw new TeamScopeError()
      return { kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.family-use.v1',
        authorityRef: receipt.id, authorityFence: receipt.fence,
        externalOrganizationId: successor.identity.organizationId, externalTeamId: successor.identity.teamId,
        uoaSubject: successor.identity.subject, uoaTokenVersion: String(successor.identity.tokenVersion),
        evidenceDigest: createHash('sha256').update(JSON.stringify([receipt.id, receipt.fence,
          current.control.evidenceDigest, successorHash, successor.identity])).digest('hex'),
        expiresAt: Math.min(Date.now() + 30_000, receipt.expiresAt, current.scope.expiresAt,
          successor.accessTokenExpiresAt),
      }
    } })
    const cap = await controls.admit(successor)
    const consumed = z.object({ consumed: z.literal(true), familyGeneration: z.number().int().positive() }).strict()
      .parse(await auth.consumePurposeCapability(cap, { purpose, receiptId: receipt.id, receiptFence: receipt.fence,
        refreshTokenHash: successorHash, encrypted, refreshTokenExpiresAt: successor.refreshTokenExpiresAt,
      }))
    if (consumed.familyGeneration !== receipt.familyGeneration + 1) throw new TeamScopeError()
    const beforeSubmission = await freshTeamAuthority()
    const ready = await auth.beginPurposeCapability(beforeSubmission.control, { purpose,
      receiptId: receipt.id, receiptFence: receipt.fence,
    })
    if (!z.object({ confirmed: z.literal(true) }).strict().safeParse(ready).success) throw new TeamScopeError()
    // Persist the encrypted successor before using the ephemeral access token.
    const preferences = await readOrUpdateUoaPersonalSettings(settings, successor, patch, input.deps)
    const [current, currentRecipient] = await Promise.all([
      freshTeamAuthority(), readUoaOrgMe(settings, successor.identity, input.deps),
    ])
    const liveRecipient = z.object({ org: z.object({ org_id: z.string(), teams: z.array(z.string()) }).passthrough(),
    }).passthrough().parse(currentRecipient)
    if (liveRecipient.org.org_id !== successor.identity.organizationId
      || !liveRecipient.org.teams.includes(successor.identity.teamId)) {
      throw new TeamScopeError('The original recipient is no longer a member of this team.')
    }
    const confirmed = await auth.beginPurposeCapability(current.control, { purpose,
      receiptId: receipt.id, receiptFence: receipt.fence,
    })
    if (!z.object({ confirmed: z.literal(true) }).strict().safeParse(confirmed).success) throw new TeamScopeError()
    const recipientAuthority = includeRecipient ? await admitRecipient(receipt, original) : undefined
    return Object.freeze({ profile: successor.profile, preferences, recipientAuthority,
      ...(includeRecipient ? { recipientFamilyUse: Object.freeze({ kind: 'uoa' as const,
        id: receipt.id, fence: receipt.fence }) } : {}),
    })
  }
  return Object.freeze({
    readCurrentPersonalSettings: async () => {
      const result = await relay()
      if (!result) throw new TeamScopeError('The original own refresh family is unavailable.')
      return result
    },
    updateCurrentPersonalPreferences: async (patch) => {
      const result = await relay(undefined, parsePersonalPreferencesPatch(patch))
      if (!result) throw new TeamScopeError('The original own refresh family is unavailable.')
      return result.preferences
    },
    readCurrentTeamNotificationPreferences: async (userId) => {
      try {
        const author = await freshTeamAuthority()
        return author.uoaIdentity ? (await relay(userId))?.preferences ?? null
          : (await readOriginalLocalNotificationRecipient(author, userId))?.preferences ?? null
      } catch { return null }
    },
    readCurrentTeamNotificationRecipient: async (userId) => {
      try {
        const author = currentTeamAuthority()
        if (!author) throw new TeamScopeError()
        if (!author.uoaIdentity) {
          const local = await readOriginalLocalNotificationRecipient(author, userId)
          if (!local) return null
          const projection = Object.freeze({ preferences: local.preferences,
            scope: local.recipient.scope, authority: local.recipient.control })
          originalRecipients.set(projection, { author, recipient: local.recipient, familyUse: local.familyUse })
          return projection
        }
        const result = await relay(userId, undefined, true)
        if (!result?.recipientAuthority || !result.recipientFamilyUse) return null
        const projection = Object.freeze({ preferences: result.preferences, scope: result.recipientAuthority.scope,
          authority: result.recipientAuthority.control })
        originalRecipients.set(projection, { author, recipient: result.recipientAuthority,
          familyUse: result.recipientFamilyUse })
        return projection
      } catch { return null }
    },
  })
}

let installed: PersonalSettingsRelay | undefined
export const installPersonalSettingsRelay = (input: Parameters<typeof createPersonalSettingsRelay>[0]): void => {
  if (installed) throw new Error('The personal settings relay is already installed.')
  installed = createPersonalSettingsRelay(input)
}
const requiredRelay = (): PersonalSettingsRelay => {
  if (!installed) throw new TeamScopeError('The original personal settings relay is unavailable.')
  return installed
}
export const readCurrentPersonalSettings = (): Promise<CurrentPersonalSettings> =>
  requiredRelay().readCurrentPersonalSettings()
export const updateCurrentPersonalPreferences = (patch: Record<string, unknown>): Promise<UserPreferences> =>
  requiredRelay().updateCurrentPersonalPreferences(patch)
export const readCurrentTeamNotificationPreferences = (userId: string): Promise<UserPreferences | null> =>
  installed ? installed.readCurrentTeamNotificationPreferences(userId) : Promise.resolve(null)
export const readCurrentTeamNotificationRecipient = (
  userId: string,
): Promise<CurrentTeamNotificationRecipient | null> =>
  installed ? installed.readCurrentTeamNotificationRecipient(userId) : Promise.resolve(null)
