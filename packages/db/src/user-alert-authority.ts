import type { Prisma } from '@prisma/client'

/** Current request authority projected from one canonical live UOA result. */
export type UserAlertCurrentAuthority = Readonly<{
  kind: 'uoa'
  organizationId: string
  userId: string
  selectedTeamId: string | null
  selectedExternalTeamId: string | null
  externalTeamIds: readonly string[]
  localTeamIds: readonly string[]
  teamProductScopes?: readonly UserAlertTeamProductScope[]
  organizationRole: string
}>

export type UserAlertTeamProductScope = Readonly<{
  teamId: string
  projectIds: readonly string[]
  taskSetIds: readonly string[]
}>

export type UserAlertVisibilityInput = {
  organizationId: string
  teamId?: string
  userId: string
  currentAuthority?: UserAlertCurrentAuthority
  teamProductScopes?: readonly UserAlertTeamProductScope[]
}

export const emptyAlertAudience: Prisma.UserAlertWhereInput = { userId: { in: [] } }

export const authorityMatchesAlertReader = (input: UserAlertVisibilityInput): boolean => {
  const authority = input.currentAuthority
  if (!authority) return true
  return authority.kind === 'uoa'
    && authority.organizationId === input.organizationId
    && authority.userId === input.userId
    && (input.teamId === undefined
      ? authority.selectedTeamId === null
      : authority.selectedTeamId === input.teamId
        && authority.localTeamIds.includes(input.teamId)
        && authority.selectedExternalTeamId !== null
        && authority.externalTeamIds.includes(authority.selectedExternalTeamId))
}

/** True only when the supplied live authority covers this exact local team. */
export const alertAuthorityIncludesTeam = (
  input: UserAlertVisibilityInput,
  teamId: string,
): boolean => {
  const authority = input.currentAuthority
  return Boolean(authority
    && authority.kind === 'uoa'
    && authority.organizationId === input.organizationId
    && authority.userId === input.userId
    && authority.localTeamIds.includes(teamId)
    && (input.teamId === undefined
      ? authority.selectedTeamId === null
      : authority.selectedTeamId === teamId
        && authority.selectedExternalTeamId !== null
        && authority.externalTeamIds.includes(authority.selectedExternalTeamId)))
}

export const organizationAdminRecipientWhere = (
  input: UserAlertVisibilityInput,
): Prisma.UserAlertWhereInput => {
  if (input.currentAuthority) {
    return ['owner', 'admin'].includes(input.currentAuthority.organizationRole)
      ? { userId: input.userId }
      : emptyAlertAudience
  }
  return { user: { organizationMembers: { some: {
    deactivatedAt: null,
    organizationId: input.organizationId,
    organization: { externalOrgId: null },
    role: { in: ['owner', 'admin'] },
  } } } }
}

/** Local membership is an authority only in a genuinely unbound organization. */
export const localOrganizationMemberWhere = (organizationId: string): Prisma.UserWhereInput => ({
  organizationMembers: {
    some: {
      deactivatedAt: null,
      organizationId,
      organization: { externalOrgId: null },
    },
  },
})

export const alertTeamIds = (input: UserAlertVisibilityInput): readonly string[] | undefined =>
  input.teamId ? [input.teamId] : input.currentAuthority?.localTeamIds

const scopedTeamProductScopes = (input: UserAlertVisibilityInput): readonly UserAlertTeamProductScope[] => {
  const scopes = input.teamProductScopes ?? input.currentAuthority?.teamProductScopes ?? []
  return input.teamId ? scopes.filter((scope) => scope.teamId === input.teamId) : scopes
}

export const alertProjectIds = (input: UserAlertVisibilityInput): readonly string[] =>
  scopedTeamProductScopes(input).flatMap((scope) => scope.projectIds)

export const alertTaskSetIds = (input: UserAlertVisibilityInput): readonly string[] =>
  scopedTeamProductScopes(input).flatMap((scope) => scope.taskSetIds)
