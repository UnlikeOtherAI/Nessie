import NessieUI
import SwiftUI

/// Domain A1: Personal settings (`/admin/personal/*` & `/settings/*`).
struct AdminPersonalRouter: View {
  let session: AdminSession

  var body: some View {
    switch session.route.section {
    case .profile: AdminProfileScreen(session: session)
    case .notifications: AdminNotificationsScreen(session: session)
    case .appearance: AdminAppearanceScreen(session: session)
    case .homeWidgets: AdminHomeWidgetsScreen(session: session)
    case .statuses: AdminStatusesScreen(session: session)
    case .status(let id): AdminStatusDetail(session: session, statusID: id)
    case .google: AdminGoogleScreen(session: session)
    case .googleAccount(let id): AdminAccountDetailScreen(session: session, accountID: id, home: .google)
    case .personalAccounts: AdminAccountsScreen(session: session)
    case .personalAccount(let id): AdminAccountDetailScreen(session: session, accountID: id, home: .personal)
    default:
      AdminScreen(title: adminText("settings.profile.title"), path: session.route.path) {
        NessieEmptyState(adminText("settingsConnections.accountPage.notFound"))
      }
    }
  }
}
