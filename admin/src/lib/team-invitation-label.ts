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
 * hiding the row or printing a dangling separator. A team with no name of its
 * own is "a team in Acme" — inside a sentence by default, or `standalone` as a
 * row's whole label ("A team in Acme") — never a made-up "Team · Acme"; with
 * neither name it is the localized team noun. Action targets remain IDs.
 */
export const teamInvitationLabel = (invite: {
  orgName?: string | null
  teamName: string | null
}, { standalone = false }: { standalone?: boolean } = {}): string => {
  const organizationName = invite.orgName?.trim()
  if (invite.teamName === null) {
    return organizationName
      ? i18n.t(standalone ? 'team.inOrganizationTitle' : 'team.inOrganization',
        { ns: 'settings', organization: organizationName })
      : i18n.t('team.team', { ns: 'settings' })
  }
  return organizationName ? `${invite.teamName} · ${organizationName}` : invite.teamName
}
