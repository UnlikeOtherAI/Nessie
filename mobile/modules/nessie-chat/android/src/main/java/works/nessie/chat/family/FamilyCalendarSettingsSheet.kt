package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Calendar settings (`admin/src/family/calendar/CalendarSettings.tsx`): how the reader's own
 * calendar stands, the one next step when it needs one, and what the family sees of it.
 * [connections] are the reader's own, as the week reports them.
 */
@Composable
internal fun FamilyCalendarSettingsSheet(
    session: PageSession, isPresented: Boolean, connections: List<JSONObject>, changed: () -> Unit, close: () -> Unit,
) {
    NessieSheet(session.fam("calendar.settings.title"), isPresented, close, size = NessieSheetSize.Large) {
        val actions = rememberActions()
        val host = LocalClientsAccountAuthorization.current
        val offered = readPage("family-providers", actions.version) { session.familyOfferedProviders() }
        val failure = session.famHome("me.connections.startFailed")
        fun connect(provider: String, connectionId: String?) {
            if (actions.busy != null) return
            actions.submit("family-consent", failure) {
                if (session.familyConsent(checkNotNull(host), provider, connectionId, calendarOnly = true)) {
                    changed()
                    close()
                }
            }
        }
        @Composable
        fun line(text: String) = NessiePageMargin { NessieText(text) }
        @Composable
        fun action(title: String, run: () -> Unit) = NessiePageMargin {
            NessieButton(title, run, fullWidth = true, enabled = actions.busy == null)
        }

        connections.filter { it.text("state") == "connected" }.forEach {
            line(session.fam("calendar.yours.connected", "account" to it.text("account")))
        }
        val providers = offered.value.orEmpty()
        if (connections.isEmpty() && providers.isNotEmpty()) {
            line(session.fam("calendar.yours.notConnected"))
            providers.forEach { provider ->
                val key = if (provider == "google") "calendar.yours.connectGoogle"
                    else "calendar.yours.connectMicrosoft"
                action(session.fam(key)) { connect(provider, null) }
            }
        }
        connections.filter { it.text("state") != "connected" }.forEach { connection ->
            val state = connection.text("state")
            val key = when (state) {
                "needs_permission" -> "calendar.yours.needsPermission"
                "needs_reauthorization" -> "calendar.yours.needsReconnect"
                else -> "calendar.yours.unavailable"
            }
            line(session.fam(key, "account" to connection.text("account")))
            if (state == "needs_permission" || state == "needs_reauthorization") {
                val next = if (state == "needs_permission") "calendar.yours.allowCalendar"
                    else "calendar.yours.reconnect"
                action(session.fam(next)) { connect(connection.text("provider"), connection.id) }
            }
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (connections.isNotEmpty()) FamilyVisibilityChoice(session, changed)
        NessiePageMargin {
            NessieButton(
                session.fam("calendar.entry.close"), close, variant = NessieButtonVariant.Plain, fullWidth = true)
        }
    }
}
