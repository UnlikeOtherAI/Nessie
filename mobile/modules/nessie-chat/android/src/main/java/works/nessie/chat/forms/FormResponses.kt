package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun FormSubmissions(session: PageSession, path: String, form: JSONObject, signup: Boolean, actions: PageActions) {
    val uriHandler = LocalUriHandler.current
    val prefix = "forms.signups."
    fun label(key: String) = if (signup) session.copy.text("ClientsNewsletter", prefix + key)
        else formsCopy(session, "submissions.$key")
    val failure = formsCopy(session, "loadFailedOne")
    val base = "$path/" + if (signup) "signups" else "submissions"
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
        (if (signup) listOf("all", "pending", "confirmed", "added", "blocked")
        else listOf("all", "unread", "marketing")).map { it to label("filters.$it") }) {
        filter = it
        selected = null
    }
    ClientMarketingField(label("search"), search, { search = it.take(200) })
    PageButton(label("search")) { query = search.trim(); selected = null }
    if (read.failed) NessieErrorState(failure, onRetry = actions::refresh)
    if (read.loading) NessieSpinner(label = session.copy("Loading…"))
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
    val rows = (previous + data?.rows(if (signup) "rows" else "submissions").orEmpty()).distinctBy { it.id }
    if (data != null && rows.isEmpty()) NessieEmptyState(label("empty"))
    NessieSection {
        for (row in rows) ClientMarketingLink(row.clientMarketingLabel(), row.text("email")) {
            selected = row
            if (!signup && row.isNull("readAt")) markRead(row.id)
        }
    }
    val next = data?.obj("meta")?.text("nextCursor").orEmpty()
    if (next.isNotEmpty() && next != cursor) {
        PageButton(if (signup) session.copy.text("ClientsNewsletter", "recipients.more") else label("more")) {
            previous = rows
            cursor = next
        }
    }
    selected?.let { row ->
        val rowPath = "$base/${segment(row.id)}"
        NessiePageHeader(row.clientMarketingLabel(), subtitle = row.text("email"))
        PageNote(session.copy.date(row.text("createdAt")))
        if (!signup && failedReceipt == row.id) {
            PageButton(session.copy("Retry"), actions.busy == null) { markRead(row.id) }
        }
        if (signup) {
            PageNote(label("states." + row.text("state")))
            if (row.text("state") == "pending") PageButton(label("resend"), actions.busy == null) {
                actions.submit("resend", failure) {
                    session.post("$rowPath/resend", JSONObject())
                    actions.refresh()
                }
            }
        } else {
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
            val email = row.text("email")
            if (email.isNotBlank()) PageButton(label("dialog.reply")) {
                val link = "mailto:" + Uri.encode(email, "@") + "?subject=" + Uri.encode(form.text("title"))
                runCatching { uriHandler.openUri(link) }
            }
        }
        val reference = row.obj("record")
        val team = reference.text("teamKey")
        val parts = listOf(reference.text("provider"), team, reference.text("recordId")).map(::segment)
        if (parts[0] in listOf("deepcrm", "hubspot") && parts.all(String::isNotEmpty)) {
            val title = if (signup) session.copy.text("ClientsNewsletter", "recipients.openContact",
                "name" to row.clientMarketingLabel()) else label("dialog.openRecord")
            PageButton(title) { session.open("/comms/customers/" + parts.joinToString("/")) }
        }
        PageButton(if (signup) session.copy.text("ClientsNewsletter", "forms.remove.confirm")
            else label("dialog.remove"), actions.busy == null) { remove = row }
    }
    val target = remove
    NessieConfirm(
        isPresented = target != null,
        title = if (signup) session.copy.text("ClientsNewsletter", "forms.remove.title", "email" to target?.text("email"))
            else label("dialog.removeAsk"),
        confirmTitle = formsCopy(session, "actions.delete"),
        cancelTitle = formsCopy(session, "actions.cancel"),
        onDismiss = { remove = null },
        onConfirm = {
            if (target != null) actions.submit("remove", failure) {
                session.exchange("$base/${segment(target.id)}", "DELETE", clientMarketingBody("delete" to true))
                remove = null
                selected = null
                actions.refresh()
            }
        },
    )
}
