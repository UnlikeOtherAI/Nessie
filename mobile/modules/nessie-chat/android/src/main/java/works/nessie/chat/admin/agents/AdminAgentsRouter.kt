package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieSpinner

/** Domain A2: Agents & agent sub-pages (`/admin/agents*`). */
@Composable
internal fun AdminAgentsRouter(session: AdminSession) {
    AdminScreen(session.page, session.adminText("agents.list.title")) { NessieSpinner() }
}
