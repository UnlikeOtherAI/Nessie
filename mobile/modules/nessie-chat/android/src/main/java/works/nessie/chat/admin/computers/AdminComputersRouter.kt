package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieSpinner

/** Domain A5: Computers & Computer Sessions. */
@Composable
internal fun AdminComputersRouter(session: AdminSession) {
    AdminScreen(session.page, session.adminText("shell.adminNav.adminNavigation.items.computers")) { NessieSpinner() }
}
