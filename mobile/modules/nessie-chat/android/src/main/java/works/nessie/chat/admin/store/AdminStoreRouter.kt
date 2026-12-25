package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieSpinner

/** Domain A3: Agent Store, Site Agents & Agent Templates. */
@Composable
internal fun AdminStoreRouter(session: AdminSession) {
    AdminScreen(session.page, session.adminText("shell.adminNav.adminNavigation.items.agentStore")) { NessieSpinner() }
}
