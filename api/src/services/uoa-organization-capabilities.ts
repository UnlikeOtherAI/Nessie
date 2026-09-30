/** The one Nessie capability that opens the Organization section. */
export const NESSIE_ORGANIZATION_MANAGE_CAPABILITY = 'nessie.organisation.manage'

/**
 * This is signed into Nessie's UOA client config and used unchanged here.
 * UOA owns the role vocabulary and answers the caller's live role; Nessie only
 * resolves its own declared capability. `owner` is structural in the shared
 * resolver, so it is intentionally absent from the grant table.
 */
export const NESSIE_UOA_ROLE_GRANTS = Object.freeze({
  org: Object.freeze({
    admin: Object.freeze([
      'members.manage',
      'teams.manage',
      'organisation.manage',
      NESSIE_ORGANIZATION_MANAGE_CAPABILITY,
    ]),
  }),
  team: Object.freeze({
    admin: Object.freeze(['members.manage', 'teams.manage']),
  }),
})

export const NESSIE_UOA_ORG_CAPABILITIES = Object.freeze([
  NESSIE_ORGANIZATION_MANAGE_CAPABILITY,
])
