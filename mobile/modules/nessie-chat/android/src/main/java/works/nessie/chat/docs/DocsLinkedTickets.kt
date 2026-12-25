package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/**
 * The tickets that link to a document, the web's `document.tickets` related group (`RelatedPanel`), under the
 * pages that link to it. The server chooses the cards and where each opens; an empty or unoffered group draws
 * nothing, and a document opened read-only from its publication has none, as on the web.
 */
@Composable
internal fun DocsLinkedTickets(session: PageSession, page: DocsPage, open: (DocsDestination) -> Unit) {
    if (page.publishedReadOnly) return
    val actions = rememberActions()
    RelatedGroup(session, actions, "document", page.id, "document.tickets") { related ->
        if (related.unavailable) NessieSection {
            NessieListRow(session.docs("related.unavailable"),
                leading = NessieRowLeading.Icon(NessieIconName.SquareCheck, NessieTone.Warning))
        }
        if (related.cards.isNotEmpty()) NessieSection(title = session.docs("related.tickets")) {
            for (card in related.cards) {
                val state = card.text("state")
                val line = listOf(if (state.isEmpty()) "" else session.projStatusLabel(state), card.text("context"))
                    .filter(String::isNotEmpty).joinToString(" · ")
                val destination = card.text("destination")
                NessieListRow(card.text("title"), subtitle = line.ifEmpty { null },
                    leading = NessieRowLeading.Icon(NessieIconName.SquareCheck),
                    accessory = NessieRowAccessory.Chevron.takeIf { destination.isNotEmpty() },
                    onClick = if (destination.isEmpty()) null else ({ open(DocsDestination.Address(destination)) }))
            }
            related.more?.let { more -> NessieListRow(session.docs("related.more"), onClick = more) }
        }
    }
}
