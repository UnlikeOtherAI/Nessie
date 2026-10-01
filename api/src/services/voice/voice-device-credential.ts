import { createHash, randomBytes } from 'node:crypto'

import type { PrismaClient, VoiceDeviceCredential } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { freshTeamAuthority, TeamAdmissionError, type TeamAdmission } from '@nessie/runtime'
import { getAuthControl } from '@nessie/db'
import { z } from 'zod'

import { createCredentialTeamAdmission, VoiceCredentialProjectionSchema,
  type VoiceCredentialProjection, type CredentialAdmissionDependencies } from '../credential-team-admission.js'

import { VoiceSessionError } from './voice-session-error.js'

/**
 * The one credential the native layer is allowed to hold.
 *
 * The Expo shell's standing rule is that the native app never sees an
 * authenticated Nessie session — auth lives in the WebView. A CallKit call has
 * to survive a locked screen and a suspended WebView, so that rule is amended
 * here rather than broken by accident: the native side may hold *this*, and
 * only the enumerated voice routes accept it.
 *
 * What makes it safe is that it is not a bare stateless JWT. It is a random
 * secret whose digest is a row, so every request re-runs the same revocation
 * checks an ordinary session does — the user generation, the exact sign-in it
 * derives from, live membership, and the device slot. A stolen token dies when
 * any of those does, instead of living to its expiry.
 */

/**
 * Distinguishes the credential from a session JWT at a glance.
 *
 * The auth hook has to decide which verifier to run before it can trust
 * anything, so the discriminator has to be in the token's shape rather than in
 * a claim. A JWT is three base64url segments joined by dots and can never
 * collide with this prefix.
 */
export const VOICE_CREDENTIAL_PREFIX = 'nvc1_'

/** 256 bits of randomness, base64url. Guessing is not a threat model. */
const TOKEN_BYTES = 32

/**
 * How long a minted credential lives.
 *
 * It has to cover the longest call the deployment allows plus the round trip
 * to refresh, because the refresh happens *from the native side mid-call* —
 * there is no foreground WebView to fall back on when the phone is locked. Two
 * hours against a 30-minute default call cap leaves room to raise the cap
 * without silently stranding calls.
 */
export const VOICE_CREDENTIAL_TTL_MS = 2 * 60 * 60_000

/**
 * How close to expiry a refresh starts returning a new token.
 *
 * Refreshing is cheap; a call dying at minute 29 because nobody refreshed at
 * minute 28 is not.
 */
export const VOICE_CREDENTIAL_REFRESH_WINDOW_MS = 30 * 60_000

export const hashVoiceCredential = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex')

export const isVoiceCredentialToken = (token: string): boolean =>
  token.startsWith(VOICE_CREDENTIAL_PREFIX)

const mintToken = (): string =>
  `${VOICE_CREDENTIAL_PREFIX}${randomBytes(TOKEN_BYTES).toString('base64url')}`

export type MintedVoiceCredential = {
  /** Returned to the caller once and never stored in this form. */
  token: string
  credential: VoiceDeviceCredential
}

/**
 * Mints a credential for one device slot.
 *
 * Called by the SPA on ordinary session auth — the WebView is the only
 * provisioning path, which is what binds the credential to a real sign-in on a
 * real device. `sessionId` is that sign-in's `sid`, so signing out kills every
 * credential it handed to the phone.
 */
export const mintVoiceDeviceCredential = async (
  prisma: PrismaClient,
  input: {
    installationId: string
    organizationId: string
    projectId: string
    sessionId: string
    teamId: string
    tokenVersion: number
    userId: string
  },
): Promise<MintedVoiceCredential> => {
  const { scope, control } = await freshTeamAuthority()
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.principalId !== input.userId || scope.organizationId !== input.organizationId
    || scope.teamId !== input.teamId || scope.authorityRef !== input.sessionId
    || scope.subjectVersion !== String(input.tokenVersion)) {
    throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original provisioning session is required.')
  }
  const installation = z.object({ id: z.string().uuid(), organizationId: z.string().uuid(),
    userId: z.string().uuid(),
  }).strict().nullable().parse(await getAuthControl().inspectCredential(control,
    { purpose: 'own_voice_provisioning_device', installationId: input.installationId }))
  if (!installation) {
    throw new VoiceSessionError(
      'VOICE_INSTALLATION_NOT_FOUND',
      'Device not found.',
      404,
    )
  }

  const token = mintToken()
  // One live credential per device slot: minting again replaces rather than
  // accumulates, so a person who reinstalls does not leave a usable token
  // behind on a phone they no longer have.
  const credential = await prisma.$transaction(async (tx) => {
    await tx.voiceDeviceCredential.updateMany({
      data: { revokedAt: new Date() },
      where: { installationId: installation.id, revokedAt: null },
    })
    return tx.voiceDeviceCredential.create({
      data: {
        expiresAt: new Date(Date.now() + VOICE_CREDENTIAL_TTL_MS),
        installationId: installation.id,
        organizationId: input.organizationId,
        projectId: input.projectId,
        sessionId: input.sessionId,
        teamId: input.teamId,
        tokenHash: hashVoiceCredential(token),
        tokenVersion: input.tokenVersion,
        userId: input.userId,
      },
    })
  })

  return { credential, token }
}

export type VoiceCredentialRejection =
  | 'VOICE_CREDENTIAL_INVALID'
  | 'VOICE_CREDENTIAL_EXPIRED'
  | 'VOICE_CREDENTIAL_REVOKED'

export type VoiceCredentialVerification =
  | { ok: true; actorContext: AuthorizedActionContext; credential: VoiceCredentialProjection; authority: TeamAdmission }
  | { ok: false; code: VoiceCredentialRejection; message: string }

/**
 * Verifies a presented credential, re-running every check a session runs.
 *
 * Deliberately not a signature check. The whole reason this is server state is
 * that a locked-phone call can outlive any of these facts, and the person has
 * to be able to end it from the web: signing out, deactivating the member, or
 * revoking the device all have to take effect on the next request rather than
 * at expiry.
 */
export const verifyVoiceDeviceCredential = async (
  _prisma: PrismaClient,
  token: string,
  deps: CredentialAdmissionDependencies = {},
): Promise<VoiceCredentialVerification> => {
  try {
    const result = await createCredentialTeamAdmission('voice_credential', deps)(token)
    return { ...result, credential: VoiceCredentialProjectionSchema.parse(result.credential), ok: true }
  } catch (error) {
    if (error instanceof TeamAdmissionError && error.code === 'AUTHORITY_UNAVAILABLE') throw error
    return { code: 'VOICE_CREDENTIAL_REVOKED', message: 'Voice credential is no longer active', ok: false }
  }
}

/** Records use, so an operator can see which device is on a call right now. */
export const touchVoiceDeviceCredential = async (
  prisma: PrismaClient,
  credentialId: string,
): Promise<void> => {
  await prisma.voiceDeviceCredential
    .update({ data: { lastUsedAt: new Date() }, where: { id: credentialId } })
    .catch(() => undefined)
}

/**
 * Rotates a credential mid-call.
 *
 * The native layer refreshes itself, because a locked phone has no foreground
 * WebView to ask. Rotation revokes the presented credential and issues a
 * successor against the same device slot and the same sign-in — so refreshing
 * can never launder a credential past a sign-out that has already happened.
 */
export const rotateVoiceDeviceCredential = async (
  prisma: PrismaClient,
  credential: VoiceCredentialProjection,
): Promise<MintedVoiceCredential> => {
  const token = mintToken()
  const next = await prisma.$transaction(async (tx) => {
    const revoked = await tx.voiceDeviceCredential.updateMany({
      data: { revokedAt: new Date() },
      where: { id: credential.id, revokedAt: null },
    })
    // Two refreshes racing: the loser must not mint a second live credential.
    if (revoked.count !== 1) {
      throw new VoiceSessionError(
        'VOICE_CREDENTIAL_REVOKED',
        'Voice credential revoked',
        401,
      )
    }
    return tx.voiceDeviceCredential.create({
      data: {
        expiresAt: new Date(Date.now() + VOICE_CREDENTIAL_TTL_MS),
        installationId: credential.installationId,
        organizationId: credential.organizationId,
        projectId: credential.projectId,
        sessionId: credential.sessionId,
        teamId: credential.teamId,
        tokenHash: hashVoiceCredential(token),
        tokenVersion: credential.tokenVersion,
        userId: credential.userId,
      },
    })
  })
  return { credential: next, token }
}

/** Revokes every live credential a device slot holds. */
export const revokeVoiceDeviceCredentials = async (
  prisma: PrismaClient,
  installationId: string,
): Promise<number> => {
  const { count } = await prisma.voiceDeviceCredential.updateMany({
    data: { revokedAt: new Date() },
    where: { installationId, revokedAt: null },
  })
  return count
}
