/**
 * The organisation's teams a person can be in: every non-system team whose
 * anchor project, or any project it holds, is the organisation's. The one
 * definition `GET /api/v1/identity/teams` and the people roster (`GET /api/v1/identity/people`) both
 * read, so a team is never listed on one and missing from the other.
 */
export const organizationTeamsWhere = (organizationId: string) => ({
  systemManaged: false,
  OR: [
    { project: { organizationId } },
    { projects: { some: { organizationId } } },
  ],
})
