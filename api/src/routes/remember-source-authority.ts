import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { SourceAuthorizationRequestSchema } from '@remember-ninja/learning'
import { authorizeRememberSources, RememberAuthorityError, learningEvaluationSourceLoader } from '@nessie/memory'
import { loadUoaDelegatedIdentitySettings, signWithUoaConfigKey,
  freshTeamAuthority, type UoaDelegatedIdentitySettings,
  type TeamAdmissionDependencies, type OriginalLearningCallbackFacts } from '@nessie/runtime'
import { authorizeRememberProcessor } from '../services/remember-processor-consent.js'
import { createRememberSourceProofVerifier, RememberSourceProofError,
  withVerifiedRememberSourceProof, type RememberSourceProofOptions } from '../services/remember-source-proof.js'

export type RememberSourceRouteDeps = {
  prisma: PrismaClient
  proofOptions?: RememberSourceProofOptions
  signingSettings?: () => UoaDelegatedIdentitySettings | null
  authority?: typeof authorizeRememberSources
  authorityDependencies?: Omit<Parameters<typeof authorizeRememberSources>[0], 'prisma'>
  continuationDependencies?: Omit<TeamAdmissionDependencies<OriginalLearningCallbackFacts>,
    'resolveAuthority' | 'confirmLiveAuthority'>
}

/** Public bypasses session middleware only: this route requires its own fixed service proof. */
export const registerRememberSourceAuthorityRoutes = (app: FastifyInstance, deps: RememberSourceRouteDeps): void => {
  let verify: ReturnType<typeof createRememberSourceProofVerifier> | undefined
  app.post('/api/internal/remember/source-authorize', { config: { public: true }, bodyLimit: 2 * 1024 * 1024 },
    async (request, reply) => {
      const parsed = SourceAuthorizationRequestSchema.safeParse(request.body)
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_source_request' })
      try {
        verify ??= createRememberSourceProofVerifier(deps.proofOptions)
        const proof = await verify(request.headers['x-remember-source-request'], parsed.data)
        const settings = (deps.signingSettings ?? loadUoaDelegatedIdentitySettings)()
        if (!settings) throw new RememberSourceProofError(503)
        const response = await withVerifiedRememberSourceProof(proof, parsed.data, async () => {
          const decision = await (deps.authority ?? authorizeRememberSources)({
            externalSourceLoader: learningEvaluationSourceLoader(deps.prisma),
            authorizeProcessor: input => authorizeRememberProcessor(deps.prisma, input),
            ...deps.authorityDependencies, prisma: deps.prisma,
          }, parsed.data)
          const now = Math.floor((deps.proofOptions?.now ?? Date.now)() / 1000)
          const original = await freshTeamAuthority()
          const expiresAt = Math.min(decision.expiresAt, Math.floor(original.scope.expiresAt / 1000), now + 30)
          if (expiresAt <= now) throw new RememberSourceProofError(503)
          const decisionToken = signWithUoaConfigKey(settings, {
            iss: deps.proofOptions?.audience ?? process.env.REMEMBER_NESSIE_ISSUER ?? 'https://api.nessie.works',
            aud: deps.proofOptions?.issuer ?? process.env.REMEMBER_UOA_AUDIENCE ?? 'https://api.remember.ninja',
            sub: parsed.data.binding.subject, iat: now, exp: expiresAt, jti: randomUUID(),
            decision: { ...decision, expiresAt },
          })
          await freshTeamAuthority()
          return { decisionToken }
        }, deps.continuationDependencies)
        return reply.send(response)
      } catch (error) {
        const status = error instanceof RememberSourceProofError ? error.status
          : error instanceof RememberAuthorityError && error.code !== 'uoa_unavailable' ? 403
            : error && typeof error === 'object' && 'code' in error
              && ['42501', 'AUTHORITY_REVOKED'].includes(String(error.code)) ? 403 : 503
        return reply.code(status).send({ error: status === 403 ? 'source_authority_denied' : 'source_authority_unavailable' })
      }
    })
}
