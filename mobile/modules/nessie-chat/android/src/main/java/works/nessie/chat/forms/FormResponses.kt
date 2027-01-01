package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun FormSubmissions(session: PageSession, path: String, form: JSONObject, actions: PageActions) {
    val uriHandler = LocalUriHandler.current
    fun label(key: String) = formsCopy(session, "submissions.$key")
    val failure = label("loadFailed")
    val base = "$path/submissions"
    var filter by remember { mutableStateOf("all") }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<JSONObject?>(null) }
    var failedReceipt by remember(base) { mutableStateOf<String?>(null) }
    fun markRead(id: String) {
        if (actions.busy != null) {
            failedReceipt = id
            return
        }
        failedReceipt = null
        actions.submitRecovering("read", { error ->
            if (error.accessLost) {
                selected = null
                actions.refresh()
            } else failedReceipt = id
            label("readError")
        }) {
            session.exchange("$base/${segment(id)}", "PATCH", clientMarketingBody("read" to true))
            actions.refresh()
        }
    }
    var remove by remember { mutableStateOf<JSONObject?>(null) }
    var cursor by remember(path, filter, query, actions.version) { mutableStateOf("") }
    var previous by remember(path, filter, query, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    val read = readPageWithPolicy(listOf(base, filter, query, cursor), actions.version, clearOnAccessLoss = true) {
        session.get(clientMarketingQuery(base, "filter" to filter, "q" to query, "cursor" to cursor))
    }
    ClientMarketingChoice(label("filterLabel"), filter,
        listOf("all", "unread", "marketing").map { value ->
            val counts = read.value?.obj("meta")?.optJSONObject("counts")
            val suffix = if (value == "all" || counts == null) "" else " (${counts.optInt(value)})"
            value to label("filters.$value") + suffix
        }) {
        filter = it
        selected = null
    }
    ClientMarketingField(label("search"), search, { search = it.take(200) })
    PageButton(label("search")) { query = search.trim(); selected = null }
    if (read.failed) NessieErrorState(failure, onRetry = actions::refresh)
    if (read.initialLoading) NessieSpinner(label = session.copy("Loading…"))
    if (read.accessLost) {
        LaunchedEffect(base) {
            previous = emptyList()
            selected = null
            failedReceipt = null
            remove = null
        }
        return
    }
    val data = read.value
    val rows = (previous + data?.rows("submissions").orEmpty()).distinctBy { it.id }
    if (data != null && rows.isEmpty()) {
        NessieEmptyState(label(if (form.obj("counts").optInt("total") == 0) "nobodyYet" else "empty"))
    }
    val total = data?.obj("meta")?.optInt("total") ?: 0
    if (rows.isNotEmpty()) PageNote(if (rows.size < total) {
        session.copy.text("ClientsForms", "submissions.showing", "shown" to rows.size, "total" to total)
    } else formsCount(session, "submissions.count", total))
    val message = form.rows("fields").firstOrNull { it.text("kind") == "textarea" }?.text("tag").orEmpty()
    NessieSection {
        for (row in rows) key(row.id) {
            val marketing = row.text("marketing").takeUnless { it == "none" }.orEmpty()
            NessieListRow(
                row.clientMarketingLabel(),
                subtitle = listOfNotNull(
                    row.text("email").takeIf { it.isNotBlank() && it != row.clientMarketingLabel() },
                    row.obj("values").text(message).takeIf { it.isNotBlank() },
                    session.copy.date(row.text("createdAt")),
                    if (marketing.isEmpty()) null else label("marketing.$marketing"),
                ).joinToString("\n"),
                subtitleLines = 5,
                isEmphasized = row.isNull("readAt"),
                accessory = NessieRowAccessory.Chevron,
                onClick = {
                    selected = row
                    if (row.isNull("readAt")) markRead(row.id)
                },
            )
        }
    }
    val next = data?.obj("meta")?.text("nextCursor").orEmpty()
    if (next.isNotEmpty() && next != cursor) {
        PageButton(label("more")) {
            previous = rows
            cursor = next
        }
    }
    selected?.let { row ->
        val email = row.text("email")
        NessieSheet(
            row.clientMarketingLabel(), isPresented = true, onClose = { selected = null },
            subtitle = email.takeIf { it.isNotBlank() && it != row.clientMarketingLabel() },
        ) {
            PageNote(session.copy.date(row.text("createdAt")))
            val marketing = row.text("marketing")
            if (marketing.isNotEmpty() && marketing != "none") PageNote(label("marketing.$marketing"))
            val flags = row.optJSONArray("flags")
            for (index in 0 until (flags?.length() ?: 0)) PageNote(label("flags." + flags!!.optString(index)))
            val origin = row.text("pageOrigin")
            PageNote(if (origin.isEmpty()) label("from." + row.text("source"))
                else session.copy.text("ClientsForms", "submissions.from.site", "origin" to origin))
            FormLocation(session, row)
            if (failedReceipt == row.id) {
                PageButton(session.copy("Retry"), actions.busy == null) { markRead(row.id) }
            }
            val values = row.obj("values")
            for (field in form.rows("fields").filter { it.text("kind") != "email" }) {
                val tag = field.text("tag")
                val answers = values.optJSONArray(tag)?.let { array ->
                    (0 until array.length()).map { array.optString(it) }
                } ?: listOf(values.text(tag))
                val options = field.rows("options").associate { it.text("value") to it.text("label") }
                val answer = when {
                    answers.none(String::isNotBlank) -> "—"
                    field.text("kind") in listOf("checkbox", "consent") -> label("yes")
                    else -> answers.joinToString(", ") { options[it] ?: it }
                }
                NessieValueRow(field.text("label"), answer)
            }
            if (email.isNotBlank()) PageButton(label("dialog.reply")) {
                val link = "mailto:" + Uri.encode(email, "@") + "?subject=" + Uri.encode(form.text("title"))
                runCatching { uriHandler.openUri(link) }
            }
            marketingRecordPath(row.obj("record"))?.let { target ->
                PageButton(label("dialog.openRecord")) {
                    selected = null
                    session.open(target)
                }
            }
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            PageButton(label("dialog.remove"), actions.busy == null) { remove = row }
        }
    }
    val target = remove
    NessieConfirm(
        isPresented = target != null,
        title = label("dialog.removeAsk"),
        confirmTitle = formsCopy(session, "actions.delete"),
        cancelTitle = formsCopy(session, "actions.cancel"),
        onDismiss = { remove = null },
        onConfirm = {
            if (target != null) actions.form(session, false, "remove") {
                session.exchange("$base/${segment(target.id)}", "DELETE", clientMarketingBody("delete" to true))
                remove = null
                selected = null
                actions.refresh()
            }
        },
    )
}
