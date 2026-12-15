import { randomUUID } from 'node:crypto'
import { persistUoaExchangeAssurance } from '../services/uoa-assurance.js'
import { captureApiFault } from '../lib/api-faults.js'
import type { FastifyInstance } from 'fastify'
import { MeResponseSchema, UserPreferencesSchema, type UoaSessionIdentity, type UserPreferences } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'

import type { SessionTokenClaims } from '../auth/session.js'
import { LoginRequestSchema } from '../contracts/auth.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import {
  buildMeResponse,
  LOCAL_AUTH_PROVIDER_ID,
  resolveConfiguredAuthProvider,
} from '../services/auth.js'
import { AuthExchangeRejectedError } from '../services/auth-exchange-error.js'
import { exchangeExternalAuthCode } from '../services/external-auth.js'
import { resolveExternalTeamSelection } from '../services/identity-display.js'
import { syncUoaProductAccountLinks } from '../services/integrations.js'
import { ensureSystemAgentsForMember } from '../services/system-agents-bootstrap.js'
import { confirmUoaDirectServiceAccess, UoaBillingError } from '../services/uoa-billing-client.js'
import { readUoaLocale, writeUoaLocale } from '../services/uoa-session.js'
import { loadSessionUserById } from '../services/users.js'
import { rateLimitFor } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import {
  rejectTeamIdentity,
  rejectTeamRecovery,
  rejectTeamTarget,
  exchangeRecoveryTeamSession,
  verifyRecoveryBearer,
} from './auth-login-recovery.js'
import { UoaTeamSessionError } from '../services/uoa-team-session.js'
import {
  assertUoaRecoveryAccountLink,
  claimUoaRecoveryAccountLink,
  UoaRecoveryAccountLinkError,
} from '../services/uoa-recovery-link.js'
import { UoaUnrecognizedRoleError } from '../services/uoa-roles.js'
import { resolveUoaTeamContext } from '../services/team-context.js'
import { UoaSubjectConflictError } from '../services/team-principal.js'
import { authenticateLocalPassword } from '../services/local-password-login.js'
import { answerLoginHandoff } from './auth-browser-handoff.js'
import type { IssueRefreshCookie } from './auth-shared.js'
import type { RouteDeps } from './types.js'

export const registerAuthLoginRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
  issueRefreshCookie: IssueRefreshCookie,
): void => {
  const {
    authSecret,
    config,
    prisma,
    buildSessionForUser,
    getAuthorizationToken,
    rateLimiter,
  } = deps

  app.post('/api/auth/session', { config: { public: true } }, async (request, reply) => {
    // CSRF posture for this cookie-bearing route: the refresh cookie it sets
    // is SameSite=None in production (admin and API are sibling subdomains —
    // deliberate), so a cross-site browser request DOES present it. A present
    // Origin must therefore name an origin this deployment serves. An absent
    // Origin is not a browser — the CLI, the desktop app and curl send none —
    // and is allowed through; only a present, unallowed Origin is refused.
    // The header is read directly rather than through deps.parseHeaderValue
    // so the narrow test harnesses that register this route with partial
    // deps keep working; IncomingHttpHeaders types origin as a single string.
    const origin = request.headers.origin
    if (
      origin
      && !isOriginAllowed({
        allowedOrigins: deps.allowedCorsOrigins,
        mode: config.mode,
        origin,
        teamHostBaseDomain: deps.teamHostBaseDomain,
      })
    ) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
      return reply
    }
    const body = parseInput(LoginRequestSchema, request.body, reply)
    if (!body) return reply
    // expectedTeam is a strict AUTHENTICATED discriminant for
    // team-switch reauthorization, never an extra claim of an ordinary
    // login. It is valid ONLY as a complete providerId=uoa code exchange
    // accompanied by a current Bearer Nessie session, so every other shape —
    // password login, a local provider, an incomplete exchange — is refused
    // at the top, before any password verification or upstream path runs.
    let recoveryClaims: SessionTokenClaims | null = null
    if (body.teamSession && !body.expectedTeam) {
      rejectTeamRecovery(reply)
      return reply
    }
    if (body.expectedTeam) {
      if (body.locale) {
        rejectTeamRecovery(reply)
        return reply
      }
      const isUoaExchange = body.providerId === 'uoa' && (body.teamSession
        ? !body.code && !body.codeVerifier && !body.redirectUri
        : Boolean(body.code && body.codeVerifier && body.redirectUri))
      const provider = isUoaExchange
        ? resolveConfiguredAuthProvider(config, body.providerId as string)
        : null
      if (!provider || provider.type !== 'uoa') {
        rejectTeamRecovery(reply)
        return reply
      }
      recoveryClaims = await verifyRecoveryBearer(request, {
        authSecret,
        getAuthorizationToken,
        prisma,
      })
      if (!recoveryClaims) {
        rejectTeamRecovery(reply)
        return reply
      }
    }
    // Brute-force guard: per-IP always, per-account (email, hashed) for the
    // password path. SSO code exchanges key only off the client IP — the
    // upstream identity is not known until the exchange succeeds.
    if (
      !(await guardAuthRequest(
        rateLimiter,
        rateLimitFor(config, 'loginIp'),
        request,
        reply,
        {
          account: rateLimitFor(config, 'loginAccount'),
          // Normalize exactly like the account lookup
          // (loadSessionUserByEmail trims + lowercases) so case/whitespace
          // variants of one email share a single counter instead of each
          // getting a fresh bucket against the same account.
          accountIdentity: body.email?.trim().toLowerCase() ?? null,
        },
      ))
    ) {
      return reply
    }

    if (body.providerId && body.providerId !== LOCAL_AUTH_PROVIDER_ID) {
      if (!body.teamSession && (!body.code || !body.codeVerifier || !body.redirectUri)) {
        sendApiError(
          reply,
          400,
          'EXTERNAL_AUTH_INCOMPLETE',
          'providerId, code, codeVerifier, and redirectUri are required',
        )
        return reply
      }
      const provider = resolveConfiguredAuthProvider(config, body.providerId)
      if (!provider) {
        sendApiError(reply, 404, 'PROVIDER_NOT_FOUND', 'Auth provider was not found', 'providerId')
        return reply
      }

      try {
        const exchange = body.teamSession && recoveryClaims && body.expectedTeam
          ? await exchangeRecoveryTeamSession(request, deps, recoveryClaims, body.expectedTeam)
          : body.code && body.codeVerifier && body.redirectUri
            ? await exchangeExternalAuthCode(provider, {
              code: body.code,
              codeVerifier: body.codeVerifier,
              redirectUri: body.redirectUri,
              theme: body.theme,
              organizationId: body.organizationId,
            })
            : null
        if (!exchange) throw new Error('The sign-in exchange is incomplete.')
        const { identity } = exchange
        const uoaSession = provider.type === 'uoa' ? exchange.uoaSession : undefined
        if (body.organizationId
          && resolveExternalTeamSelection(uoaSession?.identity.team).organizationId !== body.organizationId) {
          throw new Error('UnlikeOtherAI returned a different organization.')
        }
        if (uoaSession) await persistUoaExchangeAssurance(prisma, uoaSession, deps.encryptionKeyRing)
        let uoaLocale: UserPreferences['language']
        let localeWriteFailed = false
        if (provider.type === 'uoa' && !uoaSession) {
          throw new Error('UnlikeOtherAI did not return a renewable session proof.')
        }
        const verifiedUoaTeam = uoaSession
          ? resolveExternalTeamSelection(uoaSession.identity.team)
          : undefined
        if (
          uoaSession
          && (!verifiedUoaTeam?.organizationId || !verifiedUoaTeam.teamId)
        ) {
          throw new Error(
            'UnlikeOtherAI did not return an exact user, organization, and team.',
          )
        }
        if (uoaSession && verifiedUoaTeam?.organizationId && verifiedUoaTeam.teamId) {
          // Recovery discriminants run FIRST — immediately after parsing the
          // returned identity/team and before the billing confirm (a
          // POST side effect) or any local mutation (provisioning,
          // ProductAccountLink sync, session/family issuance, Set-Cookie).
          // Identity is the UOA SUBJECT, never the exchanged email: the same
          // subject with a changed email keeps the bearer's exact local user,
          // while a different subject (Alice's bearer, Bob's callback) is an
          // identity refusal. The returned epoch may legitimately be newer
          // than the bearer's (another device re-authenticated first), so a
          // newer returned epoch is accepted — but a REGRESSED epoch is
          // refused here, before any side effect, rather than being left to
          // the ProductAccountLink sync below.
          if (recoveryClaims && body.expectedTeam) {
          if (
            uoaSession.identity.externalSubject !== recoveryClaims.uoaIdentity?.subject
          ) {
            rejectTeamIdentity(reply)
            return reply
          }
          const returnedEpoch = uoaSession.identity.uoaTokenVersion
          // UOA must return a valid epoch for a credential Nessie is about to
          // sign into a renewal; anything else is refused before billing.
          if (
            !Number.isSafeInteger(returnedEpoch)
            || returnedEpoch < 0
          ) {
            rejectTeamIdentity(reply)
            return reply
          }
          // Non-null by the bearer guard above: the bearer's credential
          // epoch is the recovery's minimum acceptable UOA epoch.
          const bearerEpoch = recoveryClaims.uoaIdentity!.tokenVersion!
          if (returnedEpoch < bearerEpoch) {
            rejectTeamIdentity(reply)
            return reply
          }
          if (
            verifiedUoaTeam.organizationId !== body.expectedTeam.organizationId
            || verifiedUoaTeam.teamId !== body.expectedTeam.teamId
          ) {
            rejectTeamTarget(reply)
            return reply
          }
          // Pre-billing fence: the durable first-party Nessie account link
          // in the bearer's EXACT SOURCE organization claim (never an
          // ambient org lookup) must still be linked to the returned subject
          // with a valid epoch no newer than the returned one — a statement
          // about the bearer's own credential, valid even when the recovery
          // targets a DIFFERENT org (cross-org reauthorization). This is a
          // read-only proof under the user-session lock; the authoritative
          // fence is the conditional claim on the TARGET org's link inside
          // the single recovery transaction below.
          try {
            await assertUoaRecoveryAccountLink(prisma, {
              identity: {
                organizationId: verifiedUoaTeam.organizationId,
                subject: uoaSession.identity.externalSubject,
                teamId: verifiedUoaTeam.teamId,
                tokenVersion: returnedEpoch,
              },
              localOrganizationId: recoveryClaims.org,
              returnedTokenVersion: returnedEpoch,
              subject: uoaSession.identity.externalSubject,
              userId: recoveryClaims.sub,
            })
          } catch (error) {
            if (error instanceof UoaRecoveryAccountLinkError) {
              rejectTeamIdentity(reply)
              return reply
            }
            throw error
          }
          }
          await confirmUoaDirectServiceAccess({
            organizationId: verifiedUoaTeam.organizationId,
            teamId: verifiedUoaTeam.teamId,
            tokenVersion: uoaSession.identity.uoaTokenVersion,
            assuranceCredentialId: uoaSession.identity.assuranceCredentialId,
            userId: uoaSession.identity.externalSubject,
          }, { assuranceResolver: deps.uoaAssuranceResolver })
        }

        // Whether this exchange creates the person's account: the admin asks a
        // new person what they will use Nessie for before anything else.
        const firstSignIn = !recoveryClaims && uoaSession && !uoaSession.teamEntryInterface
          && !await prisma.user.findUnique({
            where: { uoaSub: uoaSession.identity.externalSubject }, select: { id: true },
          })
        let context
        try {
          context = await resolveUoaTeamContext(prisma, {
            avatarUrl: identity.avatarUrl,
            displayName: identity.displayName,
            email: identity.email,
            // UOA principals are keyed by the stable subject; generic OIDC
            // providers carry no uoaSession and keep email keying.
            uoaSub: uoaSession?.identity.externalSubject,
            // Recovery binds the context to the exact principal the bearer
            // proved: the resolver never looks up, remaps, or creates a user
            // by email (or subject claim) for this call. The bearer's own
            // organization claim is the recovery's local-org scope, and the
            // authoritative account-link fence is the conditional claim inside
            // the SINGLE recovery transaction — after the exact
            // external-team lock, before the target existing-or-create
            // branch and every membership write, with the claimed row lock
            // held to commit. A refusal aborts the whole transaction after
            // billing ran at most once, with no target, membership, session,
            // context, or cookie write.
            ...(recoveryClaims && uoaSession
              ? {
                  // The claim fences the TARGET organization's link (created
                  // there on a first entry — a cross-org reauthorization is
                  // legitimate under the per-UOA-org model); the resolver
                  // passes the org it resolved from the verified team
                  // claim. The bearer's own org claim below is only the
                  // legacy fallback scope and the pre-billing assert's home.
                  recoveryLinkClaim: (
                    transaction: Prisma.TransactionClient,
                    targetOrganizationId: string,
                  ) =>
                    claimUoaRecoveryAccountLink(transaction, {
                      identity: {
                        organizationId: verifiedUoaTeam!.organizationId!,
                        subject: uoaSession.identity.externalSubject,
                        teamId: verifiedUoaTeam!.teamId!,
                        tokenVersion: uoaSession.identity.uoaTokenVersion,
                      },
                      localOrganizationId: targetOrganizationId,
                      returnedTokenVersion: uoaSession.identity.uoaTokenVersion,
                      subject: uoaSession.identity.externalSubject,
                      userId: recoveryClaims.sub,
                      // Recovery keeps the legacy metadata byte-shape: only
                      // directory entries, never pending invitation data.
                      teamDirectory: uoaSession.teamDirectory?.entries,
                    }),
                  existingUserId: recoveryClaims.sub,
                  expectedLocalOrganizationId: recoveryClaims.org,
                }
              : {}),
            team: identity.team,
            teamEntryInterface: uoaSession?.teamEntryInterface,
            startingSetLanguage: body.locale,
            startingSetFamilyName: uoaSession?.teamEntryInterface === 'family'
              ? uoaSession.teamDirectory?.entries.find((entry) =>
                  entry.organizationId === verifiedUoaTeam?.organizationId && entry.teamId === verifiedUoaTeam?.teamId,
                )?.label : undefined,
          })
        } catch (error) {
          if (error instanceof UoaRecoveryAccountLinkError) {
            rejectTeamIdentity(reply)
            return reply
          }
          throw error
        }
        if (!context) {
          // A recovery reaching here with the bearer's exact organization
          // missing is an identity refusal, not a provisioning failure.
          if (recoveryClaims) {
            rejectTeamIdentity(reply)
            return reply
          }
          sendApiError(reply, 500, 'NO_DEFAULT_ORG', 'No organization configured for SSO provisioning')
          return reply
        }
        if (recoveryClaims && context.userId !== recoveryClaims.sub) {
          // Unreachable by construction (the recovery seam resolves exactly
          // that id); fail closed rather than ever issue for another user.
          rejectTeamIdentity(reply)
          return reply
        }
        // The team context already resolved the one principal (by subject
        // on the UOA path, by the proven bearer on recovery) and re-synced
        // the profile mirror from this exchange's verified claims — load the
        // session user by that id, never by email, and never repair the
        // stored name here.
        const sessionUser = await loadSessionUserById(prisma, context.userId)
        if (!sessionUser) {
          sendApiError(reply, 500, 'USER_NOT_FOUND', 'Failed to load authenticated user')
          return reply
        }

        let uoaSessionIdentity: UoaSessionIdentity | undefined
        if (uoaSession && verifiedUoaTeam?.organizationId && verifiedUoaTeam.teamId) {
          const uoaIdentity = uoaSession.identity
          const productLinks = {
            email: identity.email,
            externalSubject: uoaIdentity.externalSubject,
            organizationId: context.organizationId,
            uoaTokenVersion: uoaIdentity.uoaTokenVersion,
            userId: context.userId,
            team: uoaIdentity.team,
          }
          if (!recoveryClaims) {
            await syncUoaProductAccountLinks(prisma, { ...productLinks, teamDirectory: uoaSession.teamDirectory })
          } else {
            // Recovery refreshed exactly the Nessie link inside the resolver
            // transaction (epoch + directory/active tuple, atomically with the
            // membership upserts), and must not be stranded by a failure here.
            // But a cross-org reauthorization is also how a person first enters
            // an organisation they just created, and without the other
            // first-party links (DeepWater carries Ledger's identity) no agent
            // there can reach a model. So the same sync a login runs follows
            // the committed recovery, best-effort; the next login or team
            // switch repeats it.
            try {
              await syncUoaProductAccountLinks(prisma, productLinks)
            } catch (error) {
              request.log.warn({ err: error }, 'first-party account links were not synced after a recovery login')
            }
          }
          uoaSessionIdentity = {
            organizationId: verifiedUoaTeam.organizationId,
            subject: uoaIdentity.externalSubject,
            teamId: verifiedUoaTeam.teamId,
            tokenVersion: uoaIdentity.uoaTokenVersion,
            assuranceCredentialId: uoaIdentity.assuranceCredentialId,
          }
        }

        const session = await buildSessionForUser({
          organizationId: context.organizationId,
          projectId: context.projectId,
          providerId: provider.providerId,
          providerType: provider.type,
          roles: [context.orgRole],
          teamId: context.teamId,
          uoaIdentity: uoaSessionIdentity,
          userId: context.userId,
        })
        await ensureSystemAgentsForMember(
          prisma,
          { organizationId: context.organizationId, teamId: context.teamId, userId: context.userId },
          (error) => {
            captureApiFault(error, 'auth_login', 'system_agents_bootstrap_failed', request)
            request.log.error({ err: error }, 'global_agent_bootstrap_failed')
          },
        )
        const familyId = randomUUID()
        await issueRefreshCookie(request, reply, {
          userId: sessionUser.id, familyId,
          organizationId: session.claims.org,
          sessionId: session.sessionId,
          providerId: session.claims.providerId,
          providerType: session.claims.providerType,
          ...(uoaSession && session.claims.uoaIdentity
            ? {
                uoaSession: {
                  exchange: uoaSession,
                  identity: session.claims.uoaIdentity,
                },
              }
            : {}),
        })
        // The saved language is read beside the session's own UOA reads, not
        // after them. A failed settings read must not prevent sign-in.
        const readSavedLocale = () => readUoaLocale(uoaSession!.accessToken).catch(() => undefined)
        const savedLocale = uoaSession && !body.locale ? readSavedLocale() : undefined
        const me = MeResponseSchema.parse(
          await buildMeResponse(prisma, sessionUser, session.claims, config,
            { assuranceResolver: deps.uoaAssuranceResolver }),
        )
        if (uoaSession) {
          // Save the pre-login choice only after the identity and team have
          // passed every login guard. A rejected callback must not mutate
          // the person's ecosystem-wide setting. The staged cookie lets the
          // signed-in client retry a failed write.
          if (body.locale) {
            try {
              await writeUoaLocale(uoaSession.accessToken, body.locale)
              uoaLocale = body.locale
            } catch (error) {
              captureApiFault(error, 'auth_login', 'uoa_locale_write_failed', request)
              localeWriteFailed = true
            }
          }
          if (!uoaLocale) {
            const parsedLocale = UserPreferencesSchema.shape.language.safeParse(
              await (savedLocale ?? readSavedLocale()))
            if (parsedLocale.success) uoaLocale = parsedLocale.data
          }
        }
        if (uoaLocale) {
          me.user.preferences = { ...(me.user.preferences ?? {}), language: uoaLocale }
        }
        return createApiResponse({
          token: session.token,
          me,
          ...(localeWriteFailed ? { localeWriteFailed: true } : {}),
          ...(firstSignIn ? { firstSignIn: true } : {}),
          ...await answerLoginHandoff(request, deps, { browserHandoff: body.browserHandoff,
            activeTeamHandoff: body.activeTeamHandoff, redirectUri: body.redirectUri,
            claims: session.claims, familyId, sessionId: session.sessionId }),
        })
      } catch (error) {
        if (error instanceof UoaTeamSessionError) {
          // Only INTERACTION_REQUIRED and an ended sign-in send the person to the browser.
          sendApiError(reply, error.status, error.code, 'The team could not be opened from this sign-in.')
          return reply
        }
        if (error instanceof UoaBillingError && error.statusCode !== 401) {
          const denied = error.code === 'UOA_BILLING_FORBIDDEN'
          sendApiError(
            reply, denied ? 403 : 503,
            denied ? 'SERVICE_ACCESS_DENIED' : 'SERVICE_ACCESS_UNAVAILABLE',
            denied ? 'Team access was not granted.' : 'Team access cannot be verified right now.',
          )
          return reply
        }
        if (error instanceof UoaSubjectConflictError) {
          // Identity conflict: the asserted email belongs to a Nessie account
          // bound to a different UOA subject. Fail closed — never take the
          // account over, never create a duplicate. Operator resolution only.
          sendApiError(reply, 409, 'UOA_IDENTITY_CONFLICT', error.message)
          return reply
        }
        if (error instanceof UoaUnrecognizedRoleError) {
          // UOA claimed a role this deployment does not model. There is no
          // local membership row that grants nothing, so the only fail-closed
          // answer is no session at all — never a coerced `member`.
          sendApiError(reply, 403, 'UOA_ROLE_UNRECOGNIZED', error.message)
          return reply
        }
        if (error instanceof UoaBillingError) {
          const statusCode = error.upstreamStatus === 429 ? 429 : error.statusCode
          captureApiFault(error.cause ?? error, 'auth_login', 'billing_access_check_failed', request, statusCode)
        } else if (!(error instanceof AuthExchangeRejectedError)) {
          captureApiFault(error, 'auth_login', 'external_auth_failed', request)
        }
        sendApiError(
          reply,
          401,
          'EXTERNAL_AUTH_FAILED',
          error instanceof Error ? error.message : 'External authentication failed',
        )
        return reply
      }
    }

    return authenticateLocalPassword(body, request, reply, deps, issueRefreshCookie)
  })
}
