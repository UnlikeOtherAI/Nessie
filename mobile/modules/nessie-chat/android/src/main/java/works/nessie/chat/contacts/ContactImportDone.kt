package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val receiptOutcomes = listOf("imported", "skipped", "invalid", "failed", "uncertain", "pending")

/** How many are in and where, how many already were, and, on request, one receipt for every row. */
@Composable
internal fun ContactImportDone(
    session: PageSession, actions: PageActions, path: String, batch: JSONObject, lists: List<JSONObject>,
    authority: JSONObject, more: () -> Unit, retry: (Int) -> Unit,
) {
    var seeing by remember(batch.id) { mutableStateOf(false) }
    val counts = batch.obj("counts")
    val added = counts.optInt("imported")
    val existing = batch.optInt("existingRows")
    val notAdded = maxOf(0, counts.optInt("total") - added - existing)
    val list = lists.firstOrNull { it.id == batch.text("listId") }
    NessieSectionHeader(if (added == 0) session.contacts("add.done.titleNone")
    else session.contactsCount("add.done.title", added))
    val where = if (added == 0) null else if (list == null) session.contacts("add.done.inContacts")
    else session.contacts("add.done.inList", "list" to list.clientsLabel())
    val already = if (existing == 0) null else session.contactsCount(
        if (list == null) "add.done.existing" else "add.done.existingList", existing,
        "list" to list?.clientsLabel().orEmpty())
    listOfNotNull(where, already).joinToString(" ").takeIf { it.isNotEmpty() }?.let { PageNote(it) }
    if (notAdded > 0) PageNote(session.contactsCount("add.done.notAdded", notAdded))
    PageButton(session.contacts(if (seeing) "add.review.back" else "add.done.seeWhich")) { seeing = !seeing }
    if (list != null) PageButton(session.contacts("add.done.openList", "list" to list.clientsLabel()),
        actions.busy == null) { session.open(clientsQuery("/comms/customers", "list" to list.id)) }
    if (!seeing) return
    PageNote(session.contacts("import.totalRows", "count" to counts.optInt("total")))
    PageNote(receiptOutcomes.joinToString(" · ") {
        session.contacts("import.outcomes.$it") + ": " + counts.optInt(it)
    })
    batch.rows("rows").forEach { row ->
        val record = session.contactRecordPath(row.obj("recordKey"), authority)
        val code = row.text("code")
        val property = row.text("propertyKey")
        val label = batch.rows("properties").firstOrNull { it.text("key") == property }?.text("label") ?: property
        val reason = if (code.isEmpty()) "" else listOf(session.importCodeText(code), label)
            .filter { it.isNotEmpty() }.joinToString(" · ")
        NessieListRow(
            title = session.contacts("import.sourceRow") + " " + row.optInt("ordinal") + " · " +
                session.contacts("import.outcomes." + row.text("outcome")),
            subtitle = reason.ifEmpty { null },
            subtitleLines = 4,
            accessory = record?.let { NessieRowAccessory.Chevron },
            onClick = record?.let { destination -> { session.open(destination) } },
        )
        if (row.optBoolean("retryEligible") && record == null) {
            PageButton(session.contacts("import.retryRow"), actions.busy == null) { retry(row.optInt("ordinal")) }
        }
    }
    if (batch.optInt("nextRowCursor") > 0) {
        PageButton(session.contacts("profiles.showMore"), actions.busy == null, onClick = more)
    }
    PageButton(session.contacts("import.downloadIssues"), actions.busy == null) {
        actions.submitRecovering("issues", session::importFailure) {
            session.download("$path/issues.csv", "issues.csv")
        }
    }
}
