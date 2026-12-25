package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** What agents are doing on the board and which columns start work; a board that cannot say is left unmarked. */
internal suspend fun readTicketWork(session: PageSession, project: String, boardId: String): JSONObject = try {
    session.projObj("/api/v1/tasks/projects/$project/boards/${segment(boardId)}/ticket-work")
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Log.w("NessieProjects", "The board's agent work was not read", error)
    JSONObject()
}

/**
 * The mark on a column a ticket trigger starts work from, as the web draws it under the column's name.
 * Only people who can change the board ask for it.
 */
@Composable
internal fun TicketColumnStarts(session: PageSession, pickups: List<JSONObject>) {
    if (pickups.isEmpty()) return
    Column(
        Modifier.padding(horizontal = NessieSpace.s32),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        pickups.forEach { pickup ->
            val inactive = pickup.optBoolean("inactive")
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            ) {
                NessieIcon(
                    if (inactive) NessieIconName.Close else NessieIconName.Zap, size = NessieIconSize.Sm,
                    color = if (inactive) NessieColorRole.DangerText else NessieColorRole.InfoText,
                )
                NessieText(
                    line(session, pickup), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                )
            }
        }
    }
}

private fun line(session: PageSession, pickup: JSONObject): String {
    if (!pickup.optBoolean("inactive")) {
        return session.ticket("triggers.ticket.workUi.columnStarts", "agents" to pickup.text("agentName"))
    }
    val name = pickup.text("triggerName").ifEmpty { pickup.text("agentName") }
    return name + " · " + TicketWorkWords.inactiveRuleLabel(session, pickup)
}
