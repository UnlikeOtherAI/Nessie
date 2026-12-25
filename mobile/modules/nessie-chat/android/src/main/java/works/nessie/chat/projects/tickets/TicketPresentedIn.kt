package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** The messages that presented this ticket (web `RelatedPanel` `ticket.presented_in`). */
@Composable
internal fun TicketPresentedIn(store: TicketStore, taskId: String) {
    val session = store.session
    RelatedGroup(session, store.actions, "ticket", taskId, "ticket.presented_in") { found ->
        NessieSection(title = session.ticket("groups.ticket.presented_in")) {
            if (found.unavailable) NessieListRow(session.ticket("relatedUnavailable"))
            found.cards.forEach { card ->
                val destination = card.text("destination")
                NessieListRow(
                    card.text("title"), subtitle = card.text("context").ifEmpty { null },
                    leading = NessieRowLeading.Icon(NessieIconName.Message),
                    accessory = NessieRowAccessory.Chevron.takeIf { destination.isNotEmpty() },
                    onClick = if (destination.isEmpty()) null else ({
                        store.onOpenRoute?.invoke(destination)
                        Unit
                    }),
                )
            }
            found.more?.let { more ->
                NessieListRow(session.ticket("more.ticket.presented_in"), onClick = more)
            }
        }
    }
}
