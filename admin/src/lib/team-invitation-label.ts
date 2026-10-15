import i18n from '../i18n/i18n'

/**
 * How one pending team invitation names itself in the switcher, the bell and
 * the `/alerts` page.
 *
 * An invitation can come from an organisation the recipient does not belong to
 * yet, and two organisations on one domain routinely both own a team called
 * "General" — so a row that names only the team is ambiguous at best and
 * unidentifiable at worst. `orgName` is optional on the wire (older UOA builds
 * omit it), and a missing one leaves the team label alone rather than
 * hiding the row or printing a dangling separator. A canonical null team
 * name uses the existing localized team noun; action targets remain IDs.
 */
export const teamInvitationLabel = (invite: {
  orgName?: string | null
  teamName: string | null
}): string => {
  const organizationName = invite.orgName?.trim()
  const teamName = invite.teamName ?? i18n.t('team.team', { ns: 'settings' })
  return organizationName ? `${teamName} · ${organizationName}` : teamName
}
