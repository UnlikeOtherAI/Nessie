package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Documents both sides changed, which the owner settles, and notes about files that were left alone. */
@Composable
internal fun AdminComputerSyncDecisions(
    session: AdminSession,
    name: String,
    conflicts: JSONObject,
    send: (String, JSONObject) -> Unit,
) {
    val waiting = conflicts.rows("items").filter { it.text("state") in listOf("open", "resolving") }
    val (choices, notes) = waiting.partition { it.text("kind") == "conflicted_copy" }
    NessieSection {
        NessieListRow(
            session.adminText("computerPage.sync.conflicts.title"),
            subtitle = session.adminText("computerPage.sync.conflicts.description", "name" to name),
            subtitleLines = 8,
        )
        if (choices.isEmpty()) NessieListRow(session.adminText("computerPage.sync.conflicts.none"))
    }
    choices.forEach { row -> key(row.id) { AdminComputerConflict(session, name, row, send) } }
    if (conflicts.text("nextCursor").isNotEmpty()) {
        AdminComputerNote(session.adminText("computerPage.sync.conflicts.more"))
    }
    if (notes.isNotEmpty()) {
        NessieSection {
            NessieListRow(
                session.adminText("computerPage.sync.notes.title"),
                subtitle = session.adminText("computerPage.sync.notes.description", "name" to name),
                subtitleLines = 8,
            )
        }
        notes.forEach { row -> key(row.id) { AdminComputerConflict(session, name, row, send) } }
    }
}

@Composable
private fun AdminComputerConflict(
    session: AdminSession,
    name: String,
    row: JSONObject,
    send: (String, JSONObject) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val reason = row.text("reason")
    val resolving = row.text("state") == "resolving"
    val resolve = { resolution: String ->
        send(
            "/conflicts/${segment(row.id)}/resolve",
            JSONObject().put("expectedOccurredAt", row.text("occurredAt")).put("resolution", resolution),
        )
    }
    NessieSection {
        NessieListRow(
            row.text("relPath"),
            subtitle = session.adminText("computerPage.sync.reason.${reason}", "name" to name) + "\n" +
                session.computerAgo(row.text("occurredAt")),
            titleLines = 6, subtitleLines = 10,
        )
        if (resolving) {
            NessieListRow(
                session.adminText("computerPage.sync.conflicts.applying", "name" to name), titleLines = 4,
            )
        }
    }
    if (resolving) return
    val pageId = row.text("pageId")
    NessiePageMargin {
        NessieButtonRow {
            if (row.text("kind") == "conflicted_copy") {
                NessieButton(
                    session.adminText("computerPage.sync.conflicts.keepMine"), { resolve("keep_mine") },
                    size = NessieButtonSize.Compact,
                )
                NessieButton(
                    session.adminText("computerPage.sync.conflicts.keepNessie"), { resolve("keep_nessie") },
                    size = NessieButtonSize.Compact,
                )
            } else {
                NessieButton(
                    session.adminText("computerPage.sync.conflicts.dismiss"), { resolve("dismiss") },
                    size = NessieButtonSize.Compact,
                )
            }
            if (pageId.isNotEmpty()) {
                NessieButton(
                    session.adminText("computerPage.sync.conflicts.open"),
                    { scope.launch { session.openDocument(pageId) } },
                    variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                )
            }
        }
    }
}

private suspend fun AdminSession.openDocument(pageId: String) {
    val page = adminComputerOptional { get("/api/v1/knowledge/pages/${segment(pageId)}") }
    val space = page?.text("spaceId").orEmpty()
    val query = if (space.isEmpty()) "" else "spaceId=${adminQuery(space)}&"
    open("/knowledge-base?${query}pageId=${adminQuery(pageId)}")
}
