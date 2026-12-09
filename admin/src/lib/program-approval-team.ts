export const hasProgramTeamBinding = (params: URLSearchParams) =>
  params.has('approvalOrg') || params.has('approvalTeam')

/** A program return binds a request to the exact directory row picked on the shared entry. */
export const programApprovalTeam = (url: Pick<URL, 'pathname' | 'searchParams'>) => {
  if (!url.pathname.endsWith('/settings/security')) return null
  const requestId = url.searchParams.get('authorize')
  const organizationId = url.searchParams.get('approvalOrg')
  const teamId = url.searchParams.get('approvalTeam')
  return requestId && organizationId && teamId ? { requestId, organizationId, teamId } : null
}
