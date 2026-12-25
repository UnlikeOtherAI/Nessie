import NessieUI
import SwiftUI

/// Domain A4: Apps, Integrations, Company Connections & Email Addresses.
struct AdminAppsRouter: View {
  let session: AdminSession

  var body: some View {
    switch session.route.section {
    case .apps:
      AppsCataloguePage(session: session)
    case .app(let slug):
      AppDetailPage(session: session, slug: slug)
    case .integration(let slug):
      IntegrationDetailPage(session: session, slug: slug)
    case .settingsConnectApp(let slug):
      ConnectAppPage(session: session, slug: slug)
    case .connections:
      CompanyConnectionsPage(session: session)
    case .companyAccount(let id):
      ConnectedAccountPage(session: session, accountID: id, surface: .company)
    case .emailAddresses:
      EmailAddressesPage(session: session)
    case .newEmail:
      NewEmailPage(session: session)
    case .emailAccount(let id):
      ConnectedAccountPage(session: session, accountID: id, surface: .email)
    default:
      AdminScreen(title: adminText("apps.catalogue.title"), path: session.route.path) {
        NessieSpinner()
      }
    }
  }
}
