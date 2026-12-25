package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private sealed class TableCardForm {
    data class Table(val table: TableItem, val view: TableView?) : TableCardForm()
    /** A project's table this viewer is not in: which project it is for. */
    data class ProjectOnly(val project: String) : TableCardForm()
    object Deleted : TableCardForm()
    /** Not readable, live or deleted: nothing says it was deleted. */
    object CantOpen : TableCardForm()
    data class Failed(val sentence: String) : TableCardForm()
}

/** The card an agent's work posts for a table (`metadata.tableRef`), drawn from the viewer's own read
 * of the table now (`TableCard.tsx` and `table-card.ts` on the web). */
@Composable
internal fun TableChatCard(card: ConversationCard, pointer: JSONObject) {
    val session = card.session
    val tableId = pointer.text("tableId")
    var attempt by remember(tableId) { mutableIntStateOf(0) }
    val read = readPage(Triple(session.route.owner, "table-card", tableId), attempt) {
        tableCardForm(session, tableId, pointer.text("viewId"), pointer.text("projectId"))
    }
    val form = read.value
    NessieCard {
        when (form) {
            null -> if (read.failed) {
                NessieErrorState(card.t("This card is unavailable."), layout = NessieStateLayout.Inline,
                    onRetry = { attempt += 1 })
            } else {
                NessieSpinner(label = card.t("Loading…"))
            }
            is TableCardForm.Table -> {
                NessieCardHeader(form.table.name)
                CardText(
                    session.tablesCount(
                        "transfer.card.facts", form.table.rowCount,
                        "formatted" to session.tableCount(form.table.rowCount),
                        "audience" to (form.table.project?.let { it.name.orEmpty() }
                            ?: session.tables("transfer.card.wholeTeam")),
                    ),
                )
                form.view?.let { CardText(session.tables("transfer.card.view", "name" to it.name)) }
                CardLink(session, session.tables("transfer.card.open"), cardQuery(
                    "/knowledge-base/tables/" + segment(tableId), "view" to form.view?.id.orEmpty()))
            }
            is TableCardForm.ProjectOnly -> CardText(
                session.tables("transfer.card.projectOnly", "project" to form.project)
                    .replace("<strong>", "").replace("</strong>", ""))
            TableCardForm.Deleted -> CardText(session.tables("transfer.card.deleted"))
            TableCardForm.CantOpen -> CardText(session.tables("transfer.card.cantOpen"))
            is TableCardForm.Failed -> {
                CardText(form.sentence)
                NessieButton(card.t("Try again"), onClick = { attempt += 1 })
            }
        }
    }
}

private suspend fun tableCardForm(
    session: PageSession, tableId: String, viewId: String, projectId: String,
): TableCardForm = try {
    val detail = session.tableDetail(tableId)
    if (detail.table.deletedAt != null) TableCardForm.Deleted
    else TableCardForm.Table(detail.table, detail.views.firstOrNull { it.id == viewId })
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    val refusal = TableRefusalRead.of(error)
    if (refusal.code != TableRefusalCode.NOT_AVAILABLE) TableCardForm.Failed(session.tablesFailure(error))
    else tableProjectForm(session, projectId)
}

/** A protected project's name is one a non-member may read; a project the list does not name says
 * nothing about the table existing. */
private suspend fun tableProjectForm(session: PageSession, projectId: String): TableCardForm {
    if (projectId.isEmpty()) return TableCardForm.CantOpen
    return try {
        val project = session.projRows("/api/v1/tasks/projects").firstOrNull { it.id == projectId }
        if (project == null) TableCardForm.CantOpen else TableCardForm.ProjectOnly(project.text("name"))
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        TableCardForm.CantOpen
    }
}
