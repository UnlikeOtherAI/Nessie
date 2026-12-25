package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The record's tickets, the web's `crm_record.tickets` related group. The server chooses the cards and their
 * destinations; an empty or unoffered group draws nothing.
 */
@Composable
internal fun RecordTickets(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, id: String,
) {
    val seed = listOf(scope.provider, scope.objectId, id).joinToString("/") { segment(it) }
    RelatedGroup(session, actions, "crm_record", seed, "crm_record.tickets") { related ->
        if (related.unavailable) PageNote(session.records("related.unavailable"))
        if (related.cards.isEmpty()) return@RelatedGroup
        NessieSection(title = session.records("related.tickets")) {
            related.cards.forEach { card ->
                val state = card.text("state")
                val label = if (state.isEmpty()) "" else session.copy.text("Projects", "task.status.$state")
                    .let { if (it.endsWith("task.status.$state")) state.replace('_', ' ') else it }
                val line = listOf(label, card.text("context")).filter { it.isNotEmpty() }.joinToString(" · ")
                val destination = card.text("destination")
                NessieListRow(card.text("title"), subtitle = line.ifEmpty { null },
                    onClick = { if (destination.isNotEmpty()) session.open(destination) })
            }
            related.more?.let { PageButton(session.records("related.more"), onClick = it) }
        }
    }
}
