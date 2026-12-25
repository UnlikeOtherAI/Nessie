package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieSpinner

/** Domain A7: Overview, Organisation, Enterprise, Teams, People, Billing, Usage & Phone Numbers. */
@Composable
internal fun AdminOrgRouter(session: AdminSession) {
    AdminScreen(session.page, session.adminText("operations.adminPages.people")) { NessieSpinner() }
}
