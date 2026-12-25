import NessieUI
import SwiftUI

/// Domain A7: Overview, Organisation, Enterprise, Teams, People, Billing, Usage & Phone Numbers.
struct AdminOrgRouter: View {
  let session: AdminSession

  var body: some View {
    switch session.route.section {
    case .overview: OrgOverview(session: session)
    case .organisation: OrgOrganisation(session: session)
    case .enterprise: OrgEnterprise(session: session)
    case .teams: OrgTeams(session: session)
    case .team(let id): OrgTeam(session: session, teamID: id)
    case .people: OrgPeople(session: session)
    case .supervisedConversations(let userID): OrgSupervisedConversations(session: session, userID: userID)
    case .billing: OrgBilling(session: session)
    case .billingCycles: OrgBillingCycles(session: session)
    case .billingInvoices: OrgBillingInvoices(session: session)
    case .usage: OrgUsage(session: session)
    case .phoneNumbers: OrgPhoneNumbers(session: session)
    case .newPhoneNumber: OrgPhoneWizard(session: session)
    case .phoneApplication(let id): OrgPhoneApplication(session: session, applicationID: id)
    case .phoneNumber(let id): OrgPhoneNumber(session: session, numberID: id)
    case .teamPhoneNumber(let teamID, let numberID):
      OrgPhoneNumber(session: session, numberID: numberID, teamID: teamID)
    default: EmptyView()
    }
  }
}
