package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieSpinner

/** Domain A1: Personal settings (`/admin/personal/*` & `/settings/*`). */
@Composable
internal fun AdminPersonalRouter(session: AdminSession) {
    AdminScreen(session.page, session.adminText("settings.profile.title")) { NessieSpinner() }
}
