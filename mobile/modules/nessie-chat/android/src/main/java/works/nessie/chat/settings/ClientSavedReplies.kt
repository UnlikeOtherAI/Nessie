package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val KNOWLEDGE_ROOT = "/api/v1/knowledge"

@Composable
internal fun ClientSavedReplies(session: PageSession, actions: PageActions) {
    fun text(key: String) = session.clientSettings("commsSavedReplies.$key")
    var selected by remember { mutableStateOf("") }
    var creating by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    val read = readPage(session.route.owner to "saved-replies", actions.version) {
        val team = session.page("/api/v1/identity/teams").rows("data").firstOrNull { it.id == session.route.team }
        val spaces = mutableListOf<JSONObject>()
        if (team != null) {
            var cursor = ""
            val seen = mutableSetOf<String>()
            do {
                val result = session.page(clientsQuery("$KNOWLEDGE_ROOT/spaces", "limit" to "200", "cursor" to cursor))
                spaces += result.rows("data").filter { it.text("teamId") == team.id }
                cursor = result.obj("meta").text("nextCursor")
                require(cursor.isEmpty() || seen.add(cursor))
            } while (cursor.isNotEmpty())
        }
        team to spaces
    }
    PageNote(text("intro"))
    ClientsRead(session, read, actions, session.records("fields.loadFailed")) { (team, spaces) ->
        if (team == null) PageNote(text("noTeams"))
        else if (spaces.isEmpty()) {
            PageNote(text("noSpaces"))
            if (creating) {
                ClientsField(text("newSpace"), name) { name = it }
                PageButton(text("cancel"), actions.busy == null) { creating = false }
            }
            PageButton(text("createSpace"), actions.busy == null &&
                (!creating || name.isNotBlank() && name.length <= 200)) {
                if (!creating) creating = true
                else actions.submit("reply-space", session.records("fields.loadFailed")) {
                    val space = session.post("$KNOWLEDGE_ROOT/spaces", clientsBody("name" to name.trim(),
                        "teamId" to team.id, "projectId" to team.opt("projectId"), "visibility" to "team"))
                    selected = space.id
                    creating = false
                    actions.refresh()
                }
            }
        } else {
            val space = spaces.firstOrNull { it.id == selected } ?: spaces.first()
            if (spaces.size > 1) ClientsPicker(text("space"), space.id, spaces.map { it.id to it.clientsLabel() }) {
                selected = it
            }
            key(space.id) { ClientReplySpace(session, actions, space) }
        }
    }
}

@Composable
private fun ClientReplySpace(session: PageSession, actions: PageActions, space: JSONObject) {
    fun text(key: String, vararg args: Pair<String, Any?>) = session.clientSettings("commsSavedReplies.$key", *args)
    val path = "$KNOWLEDGE_ROOT/spaces/" + segment(space.id)
    val docs = "/knowledge-base/spaces/" + segment(space.id)
    var draft by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var cursor by remember(query, actions.version) { mutableStateOf("") }
    var history by remember(query, actions.version) { mutableStateOf(listOf("")) }
    var editing by remember { mutableStateOf(false) }
    var importHelp by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    val resolver = LocalContext.current.contentResolver
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && space.optBoolean("canWrite")) actions.submit("import-replies", text("importFailed")) {
            val raw = withContext(Dispatchers.IO) {
                resolver.openInputStream(uri)?.use { input ->
                    val output = java.io.ByteArrayOutputStream()
                    val buffer = ByteArray(8192)
                    while (true) {
                        val read = input.read(buffer)
                        if (read == -1) break
                        require(output.size() + read <= 2_000_000)
                        output.write(buffer, 0, read)
                    }
                    output.toString(Charsets.UTF_8.name())
                } ?: error("Unable to read file")
            }
            val result = session.post("$path/saved-reply-import", clientsBody("exportJson" to raw))
            notice = text("importDone", *listOf("created", "updated", "unchanged")
                .map { it to result.optInt(it) }.toTypedArray())
            actions.refresh()
        }
    }
    if (space.optBoolean("canWrite")) {
        PageButton(text("newReplyAction"), actions.busy == null) { editing = true }
        PageButton(text("importAction"), actions.busy == null) { importHelp = !importHelp }
        if (importHelp) {
            PageNote(text("importSummary"))
            PageNote(text("importHelp"))
            PageButton(text("importAction"), actions.busy == null) { picker.launch(arrayOf("application/json")) }
        }
    }
    ClientsLink(text("openKnowledge")) { session.open(docs) }
    if (notice.isNotEmpty()) PageNote(notice)
    ClientsField(text("search"), draft) { draft = it }
    PageButton(text("search"), draft.trim() != query) { query = draft.trim() }
    val read = readPage(listOf(session.route.owner, space.id, query, cursor), actions.version) {
        val body = clientsBody("spaceId" to space.id, "labels" to JSONArray(listOf("comms-saved-reply")),
            "mode" to "keyword", "limit" to 50)
        if (query.isNotEmpty()) body.put("query", query)
        if (cursor.isNotEmpty()) body.put("cursor", cursor)
        session.page("$KNOWLEDGE_ROOT/search", body)
    }
    ClientsRead(session, read, actions, session.records("fields.loadFailed")) { result ->
        val pages = result.rows("data").map { it.obj("page") }.filter { it.text("kind") == "document" }
        if (pages.isEmpty()) PageNote(text("empty"))
        pages.forEach { row ->
            ClientsLink(row.text("title"), listOf(row.text("summary"), text(
                if (row.text("status") == "published") "published" else "draft")).filter(String::isNotEmpty)
                .joinToString(" · ")) { session.open(clientsQuery(docs, "pageId" to row.id)) }
        }
        if (cursor.isNotEmpty()) PageButton(session.records("previous")) {
            history = history.dropLast(1)
            cursor = history.lastOrNull().orEmpty()
        }
        val next = result.obj("meta").text("nextCursor")
        if (next.isNotEmpty() && next !in history) PageButton(text("more")) {
            cursor = next
            history = history + next
        }
    }
    NessieSheet(title = text("newReplyAction"), isPresented = editing,
        onClose = { if (actions.busy == null) editing = false }) {
        var title by remember { mutableStateOf("") }
        var body by remember { mutableStateOf("") }
        var unpublished by remember { mutableStateOf<JSONObject?>(null) }
        PageNote(text("createReplyLead"))
        if (unpublished == null) {
            ClientsField(text("newReply"), title) { title = it }
            NessiePageMargin { NessieTextArea(body, { body = it }, text("save.body")) }
        } else PageNote(title)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        PageButton(text("createReply"), title.isNotBlank() && title.length <= 240 &&
            body.isNotBlank() && actions.busy == null) {
            actions.submit("publish-reply", text("replyCreateFailed")) {
                val draftPage = unpublished ?: session.post("$path/pages", clientsBody("title" to title.trim(),
                    "body" to body.trim(), "labels" to JSONArray(listOf("comms-saved-reply"))))
                    .also { unpublished = it }
                val version = draftPage.obj("latestVersion").id
                require(segment(draftPage.id).isNotEmpty() && version.isNotEmpty())
                session.post("$KNOWLEDGE_ROOT/pages/" + segment(draftPage.id) + "/publish",
                    clientsBody("expectedVersionId" to version))
                notice = text("replyCreated", "title" to title)
                editing = false
                actions.refresh()
            }
        }
    }
}
