import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import type { FileService, LedgerIdentityService, ModelClient } from '@nessie/runtime'
import type { SessionTokenClaims } from '../auth/session.js'
import { verifyPassword } from '../auth/password.js'
import { selectedTeamIdOf } from '@nessie/db'
import { createActorContextFromClaims } from './auth.js'
import { attemptPersonalAssistantAvatar } from './personal-assistant-avatar.js'
import { ensureSystemAgentsForMember } from './system-agents-bootstrap.js'
import { loadSessionUserByEmail } from './users.js'
import { createSessionIssuers } from './session-issuers.js'

export type LocalPasswordLoginFailure = {
  kind: 'refused'
  status: 400 | 401 | 403
  code: 'PASSWORD_AUTH_DISABLED' | 'PASSWORD_REQUIRED' | 'INVALID_CREDENTIALS'
  message: string
  path?: 'password'
}

export type LocalPasswordLoginSuccess = {
  kind: 'authenticated'
  user: Awaited<ReturnType<typeof loadSessionUserByEmail>> & {}
  session: Awaited<ReturnType<ReturnType<typeof createSessionIssuers>['buildLocalSession']>>
  claims: SessionTokenClaims
}

export type LocalPasswordLoginResult = LocalPasswordLoginFailure | LocalPasswordLoginSuccess

type LocalPasswordLoginDeps = {
  buildLocalSession: ReturnType<typeof createSessionIssuers>['buildLocalSession']
  config: NessieConfig
  fileService: FileService
  ledgerIdentity: LedgerIdentityService | null
  modelClient: ModelClient | null
  prisma: PrismaClient
  onBootstrapError: (error: unknown) => void
  userAgent: string | null
}

/** Credential admission for an unbound local install; it owns no HTTP or cookie behavior. */
export const authenticateLocalPassword = async (
  credentials: { email?: string; password?: string },
  deps: LocalPasswordLoginDeps,
): Promise<LocalPasswordLoginResult> => {
  if (deps.config.mode !== 'local') return {
    kind: 'refused', status: 403, code: 'PASSWORD_AUTH_DISABLED',
    message: 'Password sign-in is disabled on this deployment. Sign in with your identity provider.',
  }
  if (!credentials.email || !credentials.password) return {
    kind: 'refused', status: 400, code: 'PASSWORD_REQUIRED', message: 'Password is required', path: 'password',
  }
  const user = await loadSessionUserByEmail(deps.prisma, credentials.email)
  if (user?.uoaSub) return {
    kind: 'refused', status: 403, code: 'PASSWORD_AUTH_DISABLED',
    message: 'Sign in with UnlikeOtherAI to access this account.',
  }
  if (!user?.passwordHash || !(await verifyPassword(credentials.password, user.passwordHash))) return {
    kind: 'refused', status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password',
  }
  const primaryOrganizationMember = user.organizationMembers[0]
  if (!primaryOrganizationMember) return {
    kind: 'refused', status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password',
  }
  const organization = await deps.prisma.organization.findUnique({
    where: { id: primaryOrganizationMember.organizationId }, select: { externalOrgId: true },
  })
  if (organization?.externalOrgId) return {
    kind: 'refused', status: 403, code: 'PASSWORD_AUTH_DISABLED',
    message: 'Sign in with UnlikeOtherAI to access this organisation.',
  }
  const session = await deps.buildLocalSession(user.id, [primaryOrganizationMember.role], undefined,
    { userAgent: deps.userAgent })
  const actorContext = createActorContextFromClaims(session.claims)
  await ensureSystemAgentsForMember(deps.prisma, {
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: user.id,
  }, deps.onBootstrapError)
  await attemptPersonalAssistantAvatar({
    actorContext, config: deps.config.model, fileService: deps.fileService,
    ledgerIdentity: deps.ledgerIdentity, modelClient: deps.modelClient,
    organizationId: actorContext.tenant.organizationId, prisma: deps.prisma,
  })
  return { kind: 'authenticated', user, session, claims: session.claims }
}
