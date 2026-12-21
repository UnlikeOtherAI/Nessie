package works.nessie.chat

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.time.Instant

@Composable
internal fun DevT3Tools(session: PageSession, path: String, row: JSONObject, actions: PageActions) {
    var expanded by remember { mutableStateOf(false) }
    var group by remember { mutableStateOf("") }
    fun submit(operation: String) {
        val body = cardJson("action" to operation)
        if (operation == "snooze") body.put("snoozedUntil", Instant.now().plusSeconds(10_800).toString())
        if (operation == "create_group") body.put("name", group.trim())
        actions.submit(operation, session.dev("t3Organize.unknown.body")) {
            if (!session.post("$path/organize", body).optBoolean("ok")) throw PageFailure("ORGANIZE_FAILED")
            group = ""
            expanded = false
            actions.refresh()
        }
    }
    NessieDisclosure(session.dev("t3Organize.menu", "title" to row.text("title")), expanded, { expanded = it }) {
        val archived = row.optBoolean("archived")
        val operations = buildList {
            if (archived) add("unarchive" to "restore")
            else {
                add(if (row.optBoolean("pinned")) "unpin" to "unpin" else "pin" to "pin")
                add(if (row.optBoolean("snoozed")) "unsnooze" to "wake" else "snooze" to "snoozeIn3Hours")
                if (!row.optBoolean("running")) {
                    add(if (row.optBoolean("settled")) "unsettle" to "unsettle" else "settle" to "settle")
                    if (row.optBoolean("supportsArchive")) add("archive" to "archive")
                }
                if (!row.isNull("group")) add("ungroup" to "clearGroup")
            }
        }
        operations.forEach { (operation, key) ->
            NessieButton(session.devWord("t3Organize", key), enabled = actions.busy == null, onClick = { submit(operation) })
        }
        if (!archived && row.optBoolean("supportsGroups")) {
            NessieTextField(group, { group = it }, session.dev("t3Organize.groupDialog.name"))
            NessieButton(session.dev("t3Organize.groupDialog.confirm"), enabled = group.isNotBlank() && actions.busy == null,
                onClick = { submit("create_group") })
        }
    }
}

@Composable
internal fun DevInspect(session: PageSession, path: String, diff: Boolean, actions: PageActions) {
    var content by remember(path, diff) { mutableStateOf("") }
    NessieButton(session.dev(if (diff) "t3Session.drawers.loadDiff" else "t3Session.drawers.listFiles"),
        enabled = actions.busy == null, onClick = {
            actions.submit("inspect", session.dev("t3Session.drawers.loadFailed")) {
                val result = session.post("$path/inspect", cardJson("kind" to if (diff) "diff" else "workspace"))
                content = if (diff) {
                    (if (result.opt("result") is String) result.text("result") else result.obj("result").text("diff"))
                        .ifBlank { session.dev("t3Session.drawers.emptyDiff") }
                } else result.obj("result").rows("entries").take(120)
                    .joinToString("\n") { it.text("path").ifEmpty { it.text("name") } }
                    .ifBlank { session.dev("t3Session.drawers.noFiles") }
            }
        })
    if (content.isNotBlank()) SelectionContainer { NessieText(content, role = NessieTextRole.Mono) }
}

@Composable
internal fun DevT3Item(
    session: PageSession, path: String, row: JSONObject, pending: Set<String>, actions: PageActions,
    extra: JSONObject, expand: (String) -> Unit,
) {
    val item = extra.optJSONObject("body") ?: row.obj("item")
    val kind = item.text("type")
    val id = item.id.ifEmpty { row.text("sourceItemId") }
    val omitted = listOf("textOmitted", "outputOmitted", "filesOmitted", "promptOmitted", "resultOmitted")
        .any { item.optBoolean(it) }
    val initial = row.obj("item").obj("deferredWork").text("cursor")
    val cursor = if (initial.isNotEmpty() && initial == extra.text("initial")) extra.text("next") else initial
    if (cursor.isNotEmpty()) NessieButton(session.dev("detail.loadWork"), enabled = actions.busy == null,
        onClick = { expand(cursor) })
    when {
        omitted -> NessieButton(session.dev("detail.loadItem"), enabled = actions.busy == null, onClick = { expand("") })
        kind in setOf("approval_request", "user_input_request", "secret_request") -> {
            val request = item.text("requestId").ifBlank { id }
            if (kind == "secret_request") NessieNotice(devDetails(item.text("label"), item.text("reason")))
            else if (request in pending) DevT3Prompt(session, item, request, actions.busy == null) { body ->
                actions.submit(request, session.dev("t3Session.requests.failed")) {
                    if (!session.post("$path/respond", body).optBoolean("responded")) throw PageFailure("RESPONSE_REFUSED")
                    actions.refresh()
                }
            }
            else CardText(item.text("prompt"))
        }
        kind == "user_message" || kind == "assistant_message" ->
            DevT3Message(session, item.text("text"), item.text("at"), kind == "user_message", "")
        else -> {
            val text = (listOf("markdown", "input", "text", "output", "diffStr", "message", "summary").map { item.text(it) } +
                item.rows("steps").map { it.text("text") }).filter(String::isNotBlank).joinToString("\n")
            val title = listOf("title", "fileName", "toolName").map { item.text(it) }.firstOrNull { it.isNotBlank() }
            var expanded by remember { mutableStateOf(false) }
            if (text.isNotBlank()) NessieDisclosure(title ?: session.dev("detail.activity"), expanded, { expanded = it }) {
                SelectionContainer { NessieText(text, role = NessieTextRole.Mono) }
            }
        }
    }
}

@Composable
private fun DevT3Prompt(session: PageSession, item: JSONObject, request: String, enabled: Boolean, send: (JSONObject) -> Unit) {
    val answers = remember { mutableStateMapOf<String, List<String>>() }
    var feedback by remember { mutableStateOf("") }
    fun response() = cardJson("kind" to "respond", "requestId" to request)
    NessieCard {
        CardText(devDetails(item.text("prompt"), item.text("reason")))
        if (item.text("type") == "approval_request") {
            val labels = mapOf("accept" to "approve", "acceptForSession" to "approveSession", "decline" to "decline")
            val options = item.rows("options").ifEmpty { labels.keys.map { cardJson("decision" to it) } }
            NessieTextField(feedback, { feedback = it }, session.dev("t3Session.requests.feedbackPlaceholder"))
            options.forEach { option ->
                val code = option.text("decision")
                val title = option.text("label").ifBlank { session.devWord("t3Session.requests", labels[code] ?: code) }
                NessieButton(title, enabled = enabled, onClick = {
                    val body = response().put("decision", code)
                    if (feedback.isNotBlank()) body.put("feedback", feedback)
                    send(body)
                })
            }
        } else {
            val questions = item.rows("questions")
            questions.forEach { question ->
                CardText(question.text("question"))
                val current = answers[question.id].orEmpty()
                val multi = question.optBoolean("multiSelect")
                question.rows("options").forEach { option ->
                    val value = option.text("value").ifBlank { option.text("label") }
                    NessieChoiceRow(option.text("label"), isSelected = value in current, onClick = {
                        answers[question.id] = if (!multi) listOf(value) else if (value in current) current - value else current + value
                    })
                }
                if (!multi || question.rows("options").isEmpty()) {
                    NessieTextField(current.firstOrNull().orEmpty(), { answers[question.id] = listOf(it) },
                        session.dev("t3Session.requests.answerPlaceholder"))
                }
            }
            NessieButton(session.dev("t3Session.requests.submit"), enabled = enabled, onClick = {
                val values = JSONObject()
                questions.forEach { question ->
                    val selected = answers[question.id].orEmpty()
                    if (question.optBoolean("multiSelect")) values.put(question.id, JSONArray(selected))
                    else values.put(question.id, selected.firstOrNull())
                }
                send(response().put("answers", values))
            })
            NessieButton(session.dev("t3Session.requests.dismiss"), enabled = enabled, onClick = {
                send(cardJson("kind" to "dismiss", "requestId" to request))
            })
        }
    }
}

// A deferred page is valid only for its original anchor and range in this thread.
internal fun devExpand(extras: JSONObject, row: JSONObject, cursor: String, response: JSONObject): JSONObject {
    val key = devItemKey(row)
    val extra = JSONObject(extras.obj(key).toString())
    if (cursor.isEmpty()) extra.put("body", response.obj("item"))
    else {
        val work = row.obj("item").obj("deferredWork")
        val previous = if (extra.text("initial") == work.text("cursor")) extra.rows("rows") else emptyList()
        val range = row.obj("item").optLong("ordinal")..work.optLong("lastOrdinal")
        val page = response.rows("items").filter {
            it.text("sourceThreadId") == row.text("sourceThreadId") &&
                !it.obj("item").isNull("ordinal") && it.obj("item").optLong("ordinal") in range
        }
        extra.put("initial", work.text("cursor")).put("next", response.opt("nextCursor"))
        extra.put("rows", JSONArray((previous + page).distinctBy(::devItemKey).sortedBy { it.obj("item").optLong("ordinal") }))
    }
    return JSONObject(extras.toString()).put(key, extra)
}

internal fun devExpandedRows(data: JSONObject, extras: JSONObject): List<JSONObject> {
    val primary = data.rows("items")
    if (extras.length() == 0) return primary
    val known = primary.map(::devItemKey).toMutableSet()
    return buildList {
        for (row in primary) {
            add(row)
            val initial = row.obj("item").obj("deferredWork").text("cursor")
            val extra = extras.obj(devItemKey(row))
            if (initial.isNotBlank() && initial == extra.text("initial")) {
                addAll(extra.rows("rows").filter { known.add(devItemKey(it)) })
            }
        }
    }
}
