import { z } from 'zod'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import {
  RetainedIssuerDiscoverySchema, RetainedIssuerEnrollmentInputSchema, RetainedIssuerReviewSchema,
  RetainedImportChallengeInputSchema, RetainedImportChallengeSchema, RetainedImportGrantReviewSchema,
} from '@nessie/schemas'

export type RetainedIssuerEnrollmentInput = z.infer<typeof RetainedIssuerEnrollmentInputSchema>
export type RetainedImportGrantReview = z.infer<typeof RetainedImportGrantReviewSchema>
type MutationOptions = { signal?: AbortSignal }
const base = '/api/v1/executors/retained-t3-import'
const id = (value: string) => encodeURIComponent(z.string().uuid().parse(value))
const refusedResponse = (): never => { throw new ApiClientError('Retained source response mismatch.', 'INVALID_RESPONSE', 502) }
const RevokedGrantSchema = z.object({ grantId: z.string().uuid(), status: z.literal('revoked') }).strict()

/** Finite canonical operations shared by this page and its tool registration.
 * This transport contains no UOA approval, native proof or lease operation.
 */
export const createRetainedImportTransport = (api: ApiClient, executorId: string) => {
  const executor = z.string().uuid().parse(executorId)
  const issuerResult = (result: z.infer<typeof RetainedIssuerReviewSchema>, enrollmentId?: string) => {
    if (result.challenge.executorId !== executor || result.challenge.enrollmentId !== result.enrollmentId
      || (enrollmentId && result.enrollmentId !== enrollmentId)) refusedResponse()
    return result
  }
  const grantResult = (result: RetainedImportGrantReview, grantId?: string) => {
    if (result.challenge.executorId !== executor || result.challenge.challengeId !== result.grantId
      || result.generation !== result.challenge.grantGeneration
      || result.expiresAtMs > result.challenge.grantExpiresAtMs
      || (grantId && result.grantId !== grantId)
      || JSON.stringify(result.selection) !== JSON.stringify(result.challenge.selection)) refusedResponse()
    return result
  }
  const discover = async () => {
    const result = await api.get(`${base}/issuers?executorId=${id(executor)}`, RetainedIssuerDiscoverySchema)
    if (result.offers.some(offer => offer.executorId !== executor)) refusedResponse()
    result.enrollments.forEach(value => issuerResult(value))
    return result
  }
  const readIssuer = async (enrollmentId: string) => issuerResult(
    await api.get(`${base}/issuer-enrollments/${id(enrollmentId)}`, RetainedIssuerReviewSchema), enrollmentId)
  const readGrant = async (grantId: string) => grantResult(
    await api.get(`${base}/grants/${id(grantId)}`, RetainedImportGrantReviewSchema), grantId)
  return {
    discover, readIssuer, readGrant,
    requestIssuer: async (raw: RetainedIssuerEnrollmentInput, options: MutationOptions = {}) => {
      options.signal?.throwIfAborted()
      const input = RetainedIssuerEnrollmentInputSchema.parse(raw)
      // The route accepts an offer ID, so bind it to this page's computer first.
      const offer = (await discover()).offers.find(value => value.offerId === input.offerId)
      options.signal?.throwIfAborted()
      if (!offer) throw new ApiClientError('The source offer is unavailable.', 'RETAINED_IMPORT_UNAVAILABLE', 409)
      const result = issuerResult(await api.post(`${base}/issuer-enrollments`, input, undefined, RetainedIssuerReviewSchema, options))
      if (result.challenge.keyId !== offer.keyId || result.challenge.publicKey !== offer.publicKey
        || result.challenge.environmentId !== offer.environmentId
        || result.challenge.physicalRootKey !== offer.physicalRootKey
        || result.challenge.admittedRootKey !== offer.admittedRootKey
        || result.challenge.databaseIdentity !== offer.databaseIdentity
        || result.challenge.environmentIdentity !== offer.environmentIdentity) refusedResponse()
      return result
    },
    revokeIssuer: async (enrollmentId: string, options: MutationOptions = {}) => {
      options.signal?.throwIfAborted()
      await readIssuer(enrollmentId)
      options.signal?.throwIfAborted()
      const result = issuerResult(RetainedIssuerReviewSchema.parse(
        await api.delete(`${base}/issuer-enrollments/${id(enrollmentId)}`, undefined, options)), enrollmentId)
      if (result.status !== 'revoked') refusedResponse()
      return result
    },
    requestImport: async (raw: z.infer<typeof RetainedImportChallengeInputSchema>, options: MutationOptions = {}) => {
      options.signal?.throwIfAborted()
      const input = RetainedImportChallengeInputSchema.parse(raw)
      const issuer = await readIssuer(input.issuerEnrollmentId)
      options.signal?.throwIfAborted()
      const result = await api.post(`${base}/challenges`, input, undefined, RetainedImportChallengeSchema, options)
      if (result.executorId !== executor || result.issuerEnrollmentId !== input.issuerEnrollmentId
        || result.requestId !== input.requestId || result.issuerKeyId !== issuer.challenge.keyId
        || result.environmentId !== issuer.challenge.environmentId
        || result.physicalRootKey !== issuer.challenge.physicalRootKey
        || result.admittedRootKey !== issuer.challenge.admittedRootKey
        || result.databaseIdentity !== issuer.challenge.databaseIdentity
        || result.environmentIdentity !== issuer.challenge.environmentIdentity
        || JSON.stringify(result.recipient) !== JSON.stringify(issuer.challenge.recipient)
        || result.grantExpiresAtMs !== input.grantExpiresAtMs
        || JSON.stringify(result.selection) !== JSON.stringify(input.selection)) refusedResponse()
      return result
    },
    listGrants: async () => {
      const result = await api.get(`${base}/grants?executorId=${id(executor)}`, RetainedImportGrantReviewSchema.array())
      return result.map(value => grantResult(value))
    },
    revokeGrant: async (grantId: string, options: MutationOptions = {}) => {
      options.signal?.throwIfAborted()
      await readGrant(grantId)
      options.signal?.throwIfAborted()
      const result = RevokedGrantSchema.parse(await api.delete(`${base}/grants/${id(grantId)}`, undefined, options))
      if (result.grantId !== grantId) refusedResponse()
      return result
    },
  }
}
export type RetainedImportTransport = ReturnType<typeof createRetainedImportTransport>
