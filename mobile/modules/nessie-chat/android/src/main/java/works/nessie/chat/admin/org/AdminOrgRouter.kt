package works.nessie.chat

import androidx.compose.runtime.Composable

/** Domain A7: Overview, Organisation, Enterprise, Teams, People, Billing, Usage & Phone Numbers. */
@Composable
internal fun AdminOrgRouter(session: AdminSession) {
    when (val section = session.route.section) {
        AdminSection.Overview -> OrgOverview(session)
        AdminSection.Organisation -> OrgOrganisation(session)
        AdminSection.Enterprise -> OrgEnterprise(session)
        AdminSection.Teams -> OrgTeams(session)
        is AdminSection.Team -> OrgTeam(session, section.id)
        AdminSection.People -> OrgPeople(session)
        is AdminSection.SupervisedConversations -> OrgSupervisedConversations(session, section.userId)
        AdminSection.Billing -> OrgBilling(session)
        AdminSection.BillingCycles -> OrgBillingCycles(session)
        AdminSection.BillingInvoices -> OrgBillingInvoices(session)
        AdminSection.Usage -> OrgUsage(session)
        AdminSection.PhoneNumbers -> OrgPhoneNumbers(session)
        AdminSection.NewPhoneNumber -> OrgPhoneWizard(session)
        is AdminSection.PhoneApplication -> OrgPhoneApplication(session, section.id)
        is AdminSection.PhoneNumber -> OrgPhoneNumber(session, section.id)
        is AdminSection.TeamPhoneNumber -> OrgPhoneNumber(session, section.numberId, section.teamId)
        else -> Unit
    }
}
