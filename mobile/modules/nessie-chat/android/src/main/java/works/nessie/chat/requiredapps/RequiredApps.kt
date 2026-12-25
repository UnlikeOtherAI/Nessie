package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One app the person's team requires (`GET /api/v1/integrations/mandatory-actions`). */
internal data class RequiredAppAction(val id: String, val title: String, val sortOrder: Int)

/** The popup that asks a person to connect an app their team requires. The app core decides when it
 *  opens (mobile/src/core/services/required-apps.ts). Mirrors RequiredApps.swift. */
internal object RequiredApps {
    fun t(session: PageSession, key: String, vararg values: Pair<String, Any?>) =
        session.copy.text("RequiredApps", key, *values)

    /// What the team still asks for. An empty answer, a guest, or a failed read shows nothing.
    suspend fun pending(session: PageSession): List<RequiredAppAction> {
        if (session.route.team.isEmpty()) return emptyList()
        val me = runCatching { session.get("/api/auth/me") }.getOrNull() ?: return emptyList()
        if (me.obj("context").text("standing") == "guest") return emptyList()
        val value = runCatching { session.page("/api/v1/integrations/mandatory-actions").rows("data") }
            .getOrNull() ?: return emptyList()
        return value.mapNotNull { row ->
            if (row.text("kind") != "connect_app" || row.text("targetId").isEmpty() ||
                row.text("title").isEmpty()) return@mapNotNull null
            RequiredAppAction(row.text("targetId"), row.text("title"), row.optInt("sortOrder"))
        }
    }
}

/** The required actions, priority first like the web dialog. Connect opens the person's own connection
 *  to the app, which a team without Admin has too, in the sheet's place. */
@Composable
internal fun RequiredAppsSheet(session: PageSession) {
    val onClose = { session.emit("close") }
    var rows by remember { mutableStateOf<List<RequiredAppAction>?>(null) }
    var byName by remember { mutableStateOf(false) }
    LaunchedEffect(session.route.team) {
        val pending = RequiredApps.pending(session)
        // Somebody else, or another device, has connected them meanwhile.
        if (pending.isEmpty()) onClose() else rows = pending
    }
    NessieSheet(title = RequiredApps.t(session, "mandatory.title"), isPresented = true, onClose = onClose) {
        val value = rows
        if (value == null) NessieSpinner(label = session.copy("Loading…"))
        else {
            NessieText(RequiredApps.t(session, "mandatory.intro"), role = NessieTextRole.Caption)
            val sorted = if (byName) value.sortedBy { it.title.lowercase() } else value
            if (value.size > 1) {
                InboxChoice(RequiredApps.t(session, "mandatory.sort"), listOf(
                    RequiredApps.t(session, "mandatory.order") to { byName = false },
                    RequiredApps.t(session, "mandatory.name") to { byName = true }))
            }
            sorted.forEach { row ->
                NessieListRow(row.title, accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/settings/apps/${segment(row.id)}") })
            }
        }
    }
}
