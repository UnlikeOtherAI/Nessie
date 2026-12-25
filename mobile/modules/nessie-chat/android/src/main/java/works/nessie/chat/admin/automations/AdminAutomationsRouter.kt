package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieSpinner

/** Domain A6: Automations, Triggers, Batch Jobs & Workflow Designer. */
@Composable
internal fun AdminAutomationsRouter(session: AdminSession) {
    AdminScreen(session.page, session.adminText("shell.adminNav.adminNavigation.items.automations")) { NessieSpinner() }
}
