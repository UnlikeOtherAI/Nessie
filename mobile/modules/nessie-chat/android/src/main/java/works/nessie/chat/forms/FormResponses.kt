package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun FormPublication(session: PageSession, form: JSONObject, signup: Boolean) {
    val origin = Uri.parse(session.route.origin)
    if (origin.scheme !in listOf("http", "https") || origin.host.isNullOrEmpty() || origin.userInfo != null) {
        NessieErrorState(formsCopy(session, "loadFailedOne"))
        return
    }
    val path = if (signup) "/newsletter/subscribe/" else "/contact/"
    val url = origin.buildUpon().path(path + form.id).clearQuery().fragment(null).build().toString()
    val clipboard = LocalContext.current.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val uriHandler = LocalUriHandler.current
    var copied by remember(url) { mutableStateOf(false) }
    PageButton(formsCopy(session, "openPage")) { uriHandler.openUri(url) }
    PageNote(url)
    PageButton(formsCopy(session, if (copied) "embed.copied" else "copy")) {
        clipboard.setPrimaryClip(ClipData.newPlainText(formsCopy(session, "openPage"), url))
        copied = true
    }
}

@Composable
internal fun FormSubmissions(session: PageSession, path: String, signup: Boolean, actions: PageActions) {
    val prefix = "forms.signups."
    fun label(key: String) = if (signup) session.copy.text("ClientsNewsletter", prefix + key)
        else formsCopy(session, "submissions.$key")
    val failure = formsCopy(session, "loadFailedOne")
    val base = "$path/" + if (signup) "signups" else "submissions"
    var filter by remember { mutableStateOf("all") }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<JSONObject?>(null) }
    var remove by remember { mutableStateOf<JSONObject?>(null) }
    var cursor by remember(path, filter, query, actions.version) { mutableStateOf("") }
    var previous by remember(path, filter, query, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    val read = readPage(listOf(base, filter, query, cursor), actions.version) {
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
    val data = read.value
    val rows = (previous + data?.rows(if (signup) "rows" else "submissions").orEmpty()).distinctBy { it.id }
    if (data != null && rows.isEmpty()) NessieEmptyState(label("empty"))
    NessieSection {
        for (row in rows) ClientMarketingLink(row.clientMarketingLabel(), row.text("email")) {
            selected = row
            if (!signup && row.isNull("readAt")) actions.submit("read", failure) {
                session.exchange("$base/${segment(row.id)}", "PATCH", clientMarketingBody("read" to true))
                actions.refresh()
            }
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
        if (signup) {
            PageNote(label("states." + row.text("state")))
            if (row.text("state") == "pending") PageButton(label("resend"), actions.busy == null) {
                actions.submit("resend", failure) {
                    session.post("$rowPath/resend", JSONObject())
                    actions.refresh()
                }
            }
        } else {
            row.rows("answers").forEach { answer ->
                PageNote(listOf(answer.text("label"), answer.optString("value")).joinToString(" · "))
            }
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
                selected = null
                actions.refresh()
            }
        },
    )
}
