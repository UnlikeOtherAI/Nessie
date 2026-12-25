package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** How the board is drawn and narrowed. Applied together, so the address is written once. */
@Composable
internal fun TicketBoardFilters(
    session: PageSession, model: TicketBoardModel, people: List<JSONObject>, types: List<JSONObject>,
    draft: TicketBoardAddress, change: (TicketBoardAddress) -> Unit,
) {
    val remote = model.tasks.mapNotNull { TicketRemotePerson.of(it) }.distinctBy { it.value }
    val assignees = listOf(
        NessieOption("all", session.ticket("board.assigneeFilter.allAssignees")),
        NessieOption("me", session.ticket("board.assigneeFilter.myIssues")),
        NessieOption("unassigned", session.ticket("board.assigneeFilter.unassigned")),
    ) + people.map { NessieOption("user:${it.id}", it.text("displayName")) } +
        remote.map {
            NessieOption(it.value, it.name, detail = session.ticket("board.assigneeFilter.notMapped"))
        }
    val kinds = listOf(
        NessieOption("all", session.proj("boardTypeFilter.allTypes")),
        NessieOption("none", session.proj("boardTypeFilter.noType")),
    ) + types.map { NessieOption(it.id, session.projTypeName(it)) }
    NessiePageMargin {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
            NessieSegmentedControl(
                session.ticket("boardView.configure"), draft.view, { change(draft.copy(view = it)) },
                listOf(
                    NessieOption("cards", session.ticket("boardView.cards")),
                    NessieOption("lines", session.ticket("boardView.lines")),
                    NessieOption("list", session.ticket("boardView.list")),
                ),
            )
            val who = session.ticket("board.assigneeFilter.label")
            NessieFormField(who) {
                NessieSelect(who, draft.assignee, { change(draft.copy(assignee = it)) }, assignees)
            }
            val kind = session.proj("boardTypeFilter.label")
            NessieFormField(kind) {
                NessieSelect(kind, draft.type, { change(draft.copy(type = it)) }, kinds)
            }
            NessieSwitchRow(
                session.ticket("boardView.showArchived"), draft.archived, { change(draft.copy(archived = it)) },
                detail = session.ticket("boardView.showArchivedHelp"),
            )
        }
    }
}
