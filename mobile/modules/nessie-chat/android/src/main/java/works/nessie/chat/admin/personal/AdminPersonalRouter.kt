package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*

/** Domain A1: Personal settings (`/admin/personal/...` and `/settings/...`). */
@Composable
internal fun AdminPersonalRouter(session: AdminSession) {
    when (val section = session.route.section) {
        AdminSection.Profile -> AdminProfileScreen(session)
        AdminSection.Notifications -> AdminNotificationsScreen(session)
        AdminSection.Appearance -> AdminAppearanceScreen(session)
        AdminSection.HomeWidgets -> AdminHomeWidgetsScreen(session)
        AdminSection.Statuses -> AdminStatusesScreen(session)
        is AdminSection.Status -> AdminStatusDetail(session, section.id)
        AdminSection.Google -> AdminGoogleScreen(session)
        is AdminSection.GoogleAccount -> AdminAccountDetailScreen(session, section.id, AdminAccountHome.Google)
        AdminSection.PersonalAccounts -> AdminAccountsScreen(session)
        is AdminSection.PersonalAccount ->
            AdminAccountDetailScreen(session, section.id, AdminAccountHome.Personal)
        else -> AdminScreen(session.page, session.adminText("settings.profile.title")) {
            NessieEmptyState(session.adminText("settingsConnections.accountPage.notFound"))
        }
    }
}
