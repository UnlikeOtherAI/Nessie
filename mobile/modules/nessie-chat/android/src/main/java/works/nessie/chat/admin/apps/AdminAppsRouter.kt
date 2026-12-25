package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieSpinner

/** Domain A4: Apps, Integrations, Company Connections & Email Addresses. */
@Composable
internal fun AdminAppsRouter(session: AdminSession) {
    AdminScreen(session.page, session.adminText("shell.adminNav.adminNavigation.items.apps")) { NessieSpinner() }
}
