package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val SAVED_REPLY = "comms-saved-reply"
private const val SPACES = "/api/v1/knowledge/spaces"
private val mergeField = Regex("""\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}""")

internal fun replyFields(body: String) = mergeField.findAll(body).map { it.groupValues[1] }.toSet()

internal fun fillReplyNames(body: String, name: String): String {
    if (name.isBlank()) return body
    return mergeField.replace(body) { match ->
        when (match.groupValues[1]) {
            "name" -> name.trim()
            "first_name" -> name.trim().takeWhile { !it.isWhitespace() }
            else -> match.value
        }
    }
}

internal fun JSONObject.replyLanguage() =
    text("preferredLanguage").ifEmpty { optJSONArray("languages")?.optString(0).orEmpty() }

private fun templateBody(template: JSONObject, provider: String, preferred: String): String? {
    val variants = template.rows("variants").filter { it.text("channel") == provider }
        .sortedWith(compareBy<JSONObject> { it.text("language") }.thenByDescending { it.optInt("revision") })
    for (language in listOf(preferred, template.text("defaultLanguage")).filter(String::isNotEmpty)) {
        val row = variants.firstOrNull { it.text("language").equals(language, true) }
            ?: variants.firstOrNull { it.text("language").substringBefore('-').equals(language.substringBefore('-'), true) }
        if (row != null) return row.text("body")
    }
    return null
}

@Composable
internal fun InboxTemplatePicker(
    session: PageSession, provider: String, policy: JSONObject, name: String, close: () -> Unit,
    insert: (String) -> Unit,
) {
    val actions = rememberActions()
    val read = readPage(provider, actions.version) {
        session.get(clientsQuery("/api/v1/comms/outreach/templates", mapOf("channel" to provider)))
            .rows("templates").filter { it.text("archivedAt").isEmpty() }
            .sortedBy { it.text("name") }.mapNotNull { row ->
                templateBody(row, provider, policy.replyLanguage())?.let { row to it }
            }
    }
    NessieSheet(session.inbox("templates.composer.insert"), true, close) {
        if (read.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
        else if (read.initialLoading) NessieSpinner(label = session.copy("Loading…"))
        else if (read.value.isNullOrEmpty()) {
            PageNote(session.inbox("templates.composer.empty", "channel" to session.inbox("providers.$provider")))
            PageButton(session.inbox("templates.composer.manage")) { close(); session.open("/comms/outreach?tab=templates") }
        } else for ((row, body) in read.value) {
            NessieListRow(row.text("name").ifEmpty { row.text("label") }, subtitle = body, subtitleLines = 3,
                onClick = { insert(fillReplyNames(body, name)); close() })
        }
    }
}

@Composable
internal fun InboxSavedPicker(session: PageSession, draft: String, close: () -> Unit, insert: (String) -> Unit) {
    val actions = rememberActions()
    val read = readPage(session.route.team, actions.version) {
        val all = mutableListOf<JSONObject>()
        var cursor = ""
        val seen = mutableSetOf<String>()
        do {
            val page = session.page(clientsQuery(SPACES, mapOf("limit" to "200", "cursor" to cursor)))
            all.addAll(page.rows("data").filter { it.text("teamId") == session.route.team })
            cursor = page.obj("meta").text("nextCursor")
        } while (cursor.isNotEmpty() && seen.add(cursor))
        all
    }
    val spaces = read.value.orEmpty()
    var id by remember { mutableStateOf("") }
    val space = spaces.firstOrNull { it.id == id } ?: spaces.firstOrNull()
    var writing by remember(space?.id) { mutableStateOf(false) }
    val enabled = actions.busy == null
    NessieSheet(session.inbox("composer.savedReplies"), true, { if (enabled) close() }) {
        if (read.initialLoading) NessieSpinner(label = session.copy("Loading…"))
        else if (read.failed) NessieErrorState(session.inbox("saved.picker.unavailable"), onRetry = actions::refresh)
        else if (space == null) {
            NessieEmptyState(session.inbox("saved.noSpaces"))
            PageButton(session.inbox("saved.manage")) { close(); session.open("/comms/saved-replies") }
        }
        else {
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            NessieSelect(session.inbox("saved.space"), space.id, { if (enabled) id = it },
                spaces.map { NessieOption(it.id, it.text("name").ifEmpty { it.text("label") }) })
            if (writing) {
                var title by remember { mutableStateOf("") }
                var content by remember { mutableStateOf(draft) }
                PageNote(session.inbox("saved.save.review"))
                NessieTextField(title, { title = it }, session.inbox("saved.save.name"), enabled = enabled)
                NessieTextArea(content, { content = it }, session.inbox("saved.save.body"), enabled = enabled)
                PageButton(session.inbox("saved.save.draft"), enabled && title.isNotBlank() && content.isNotBlank() &&
                    space.optBoolean("canWrite")) {
                    actions.submit("save", session.inbox("saved.picker.unavailable")) {
                        val page = session.post("$SPACES/${segment(space.id)}/pages", JSONObject()
                            .put("title", title).put("body", content).put("labels", JSONArray().put(SAVED_REPLY)))
                        close()
                        session.open("/knowledge-base/spaces/${segment(space.id)}?pageId=${segment(page.id)}")
                    }
                }
            } else {
                SavedReplySearch(session, space.id, actions) { insert(it); close() }
                if (space.optBoolean("canWrite") && draft.isNotBlank())
                    PageButton(session.inbox("saved.picker.saveDraft"), enabled) { writing = true }
            }
        }
    }
}

@Composable
private fun SavedReplySearch(session: PageSession, space: String, actions: PageActions, insert: (String) -> Unit) {
    var query by remember { mutableStateOf("") }
    var cursor by remember(space, query) { mutableStateOf("") }
    var previous by remember(space, query) { mutableStateOf(emptyList<JSONObject>()) }
    val pages = readPage(Triple(space, query, cursor), actions.version) {
        delay(200)
        val input = JSONObject().put("spaceId", space).put("labels", JSONArray().put(SAVED_REPLY))
            .put("limit", 50).put("mode", "keyword")
        if (query.isNotEmpty()) input.put("query", query)
        if (cursor.isNotEmpty()) input.put("cursor", cursor)
        session.page("/api/v1/knowledge/search", input)
    }
    val hits = (previous + pages.value?.rows("data").orEmpty().map { it.obj("page") }).distinctBy { it.id }
        .filter { it.text("kind") == "document" && it.text("status") == "published" &&
            it.obj("publishedVersion").text("body").isNotBlank() }
    val next = pages.value?.obj("meta")?.text("nextCursor").orEmpty()
    NessieSearchField(query, { query = it }, placeholder = session.inbox("saved.search"))
    if (pages.initialLoading) NessieSpinner(label = session.copy("Loading…"))
    else if (pages.failed) NessieErrorState(session.inbox("saved.picker.unavailable"), onRetry = actions::refresh)
    else if (hits.isEmpty()) NessieEmptyState(session.inbox("saved.picker.empty"))
    hits.forEach { hit ->
        NessieListRow(hit.text("title"), subtitle = hit.text("summary").ifEmpty { null }, onClick = {
            actions.submit("insert", session.inbox("saved.picker.unavailable")) {
                val page = session.get("/api/v1/knowledge/pages/" + segment(hit.id))
                val labels = page.getJSONArray("labels")
                val body = page.obj("publishedVersion").text("body")
                check(page.text("spaceId") == space && page.text("status") == "published" && body.isNotBlank() &&
                    (0 until labels.length()).any { labels.optString(it) == SAVED_REPLY })
                insert(body)
            }
        })
    }
    if (next.isNotEmpty() && next != cursor) PageButton(session.inbox("saved.more")) { previous = hits; cursor = next }
}
