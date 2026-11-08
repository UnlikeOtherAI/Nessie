/** Canonical theme bootstrap for billing journeys; other sidebar fixtures stay unchanged. */
export const respondBillingShell = async (route, shell) => {
  if (new URL(route.request().url()).pathname === '/api/themes') {
    return route.fulfill({ json: { data: { themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true } } })
  }
  return shell.respond(route)
}
