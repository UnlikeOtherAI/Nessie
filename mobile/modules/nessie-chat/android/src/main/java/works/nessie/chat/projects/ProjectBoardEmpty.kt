package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** The board has cards and the chosen person or type leaves none of them: this view is empty. */
internal fun filteredOut(address: TicketBoardAddress, tasks: List<JSONObject>, model: TicketBoardModel): Boolean =
    (address.assignee != "all" || address.type != "all") && tasks.isNotEmpty() && model.visible.isEmpty()

@Composable
internal fun BoardFilteredEmpty(
    session: PageSession, address: TicketBoardAddress, apply: (TicketBoardAddress) -> Unit,
) {
    val title = if (address.type != "all") "boardTypeFilter.noCards" else "board.noCardsForAssignee"
    NessieEmptyState(
        session.proj(title), message = session.proj("board.filteredEmptyDescription"),
        icon = NessieIconName.Filter,
    ) {
        if (address.assignee != "all") {
            NessieButton(session.proj("board.showAllAssignees"), onClick = { apply(address.copy(assignee = "all")) })
        }
        if (address.type != "all") {
            NessieButton(session.proj("boardTypeFilter.showAll"), onClick = { apply(address.copy(type = "all")) })
        }
    }
}
