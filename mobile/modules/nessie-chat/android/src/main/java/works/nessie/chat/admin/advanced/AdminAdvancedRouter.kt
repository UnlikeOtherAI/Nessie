package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieSpinner

/** Domain A8: AI Models, Security & Advanced/Super-Admin tools. */
@Composable
internal fun AdminAdvancedRouter(session: AdminSession) {
    AdminScreen(session.page, session.adminText("operations.adminPages.models")) { NessieSpinner() }
}
