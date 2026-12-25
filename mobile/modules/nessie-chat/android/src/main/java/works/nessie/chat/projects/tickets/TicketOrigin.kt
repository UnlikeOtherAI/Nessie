package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Where a ticket came from: the item it mirrors on a connected tool, and the Clients conversations it
 * was made from, with Open only for a reader who may read them.
 */
@Composable
internal fun TicketOrigin(store: TicketStore) {
    val session = store.session
    val links = LocalUriHandler.current
    val link = store.held.obj("externalLink")
    val url = link.text("externalUrl").takeIf { Uri.parse(it).scheme in setOf("https", "http") }
    val support = store.held.optJSONObject("supportSources")
    val source = store.held.optJSONObject("clientConversation")
    if (url == null && support == null && source == null) return

    fun open(conversation: String) {
        store.onOpenRoute?.invoke("/comms/conversations/${segment(conversation)}")
    }

    NessieSection {
        url?.let { address ->
            NessieListRow(
                session.ticket(
                    "board.openExternal", "key" to link.text("externalKey"),
                    "provider" to projectsProviderName(link.text("provider")),
                ),
                leading = NessieRowLeading.Icon(NessieIconName.ExternalLink),
                onClick = { links.openUri(address) },
            )
        }
        if (support != null) {
            SupportSources(session, support, ::open)
        } else if (source != null) {
            val readable = source.optBoolean("readable")
            NessieListRow(
                session.ticket("taskDialog.fromConversation"),
                subtitle = session.ticket("taskDialog.openConversation").takeIf { readable },
                leading = NessieRowLeading.Icon(NessieIconName.Message),
                accessory = NessieRowAccessory.Chevron.takeIf { readable },
                onClick = if (readable) ({ open(source.text("conversationId")) }) else null,
            )
        }
    }
}

@Composable
private fun SupportSources(session: PageSession, support: JSONObject, open: (String) -> Unit) {
    NessieListRow(
        session.ticket("triage.${support.text("triage")}"),
        leading = NessieRowLeading.Icon(NessieIconName.Message),
    )
    support.rows("sources").forEach { row ->
        val summaries = row.optJSONArray("summaries")
        val said = (0 until (summaries?.length() ?: 0)).joinToString("\n") { summaries?.optString(it).orEmpty() }
        NessieListRow(
            row.text("channel"),
            subtitle = said.ifEmpty { session.ticket("taskDialog.openConversation") },
            accessory = NessieRowAccessory.Chevron, subtitleLines = 8,
            onClick = { open(row.text("conversationId")) },
        )
    }
    val restricted = support.optInt("restricted")
    if (restricted > 0) NessieListRow(session.ticket("triage.restricted", "count" to restricted))
}

/** The board settings tab that edits what a field offers; null for a ticket on no board. */
internal fun TicketStore.manageBoard(tab: String): (() -> Unit)? {
    val open = onOpenRoute ?: return null
    if (projectId.isEmpty() || boardId.isEmpty()) return null
    return { open("${projBoardSettingsPath(projectId, boardId)}?tab=$tab") }
}
