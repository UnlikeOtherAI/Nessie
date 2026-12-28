package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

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

/** One thing a T3 thread did, with the facts the web's row shows for it. */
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
    val at = listOf("completedAt", "updatedAt", "startedAt").map { item.text(it) }
        .firstOrNull { it.isNotEmpty() }.orEmpty()
    val title = item.text("title")
    var expanded by remember(id) { mutableStateOf(false) }
    val load: @Composable () -> Unit = {
        if (omitted) NessieButton(session.dev("detail.loadItem"), enabled = actions.busy == null,
            onClick = { expand("") })
    }
    val fold: @Composable (String, String, @Composable () -> Unit) -> Unit = { label, detail, content ->
        NessieDisclosure(label, expanded, { expanded = it }, detail = detail.ifEmpty { null }) {
            content()
            load()
        }
    }
    if (cursor.isNotEmpty()) NessieButton(session.dev("detail.loadWork"), enabled = actions.busy == null,
        onClick = { expand(cursor) })
    when (kind) {
        "user_message", "assistant_message" -> {
            DevT3Message(session, item.text("text"), at, kind == "user_message",
                if (row.text("visibility") == "inherited") session.dev("detail.inherited") else "")
            load()
        }
        "proposed_plan" -> {
            DevT3Message(session, item.text("markdown"), at, false, "", session.dev("t3Session.items.plan"))
            load()
        }
        "reasoning" -> if (item.text("text").isNotEmpty() || omitted) {
            fold(title.ifEmpty { session.dev("t3Session.items.thinking") }, "") {
                CardProse(session, item.text("text"))
            }
        }
        "command_execution" -> {
            val input = item.text("input")
            val label = "$ " + title.ifEmpty { input.lineSequence().firstOrNull().orEmpty().take(90) }
                .ifEmpty { session.dev("t3Session.items.command") }
            val exit = if (item.opt("exitCode") is Number) {
                session.dev("t3Session.items.exitCode", "code" to item.optInt("exitCode"))
            } else ""
            fold(label, exit) {
                DevCode(input)
                DevCode(item.text("output"))
            }
        }
        "file_change" -> {
            val counts = listOfNotNull(
                if (item.opt("additions") is Number) "+" + item.optInt("additions") else null,
                if (item.opt("deletions") is Number) "-" + item.optInt("deletions") else null,
            ).joinToString(" ")
            fold(item.text("fileName").ifEmpty { session.dev("t3Session.items.fileChange") }, counts) {
                DevCode(item.text("diffStr"))
            }
        }
        "dynamic_tool" -> fold(
            title.ifEmpty { item.text("toolName").ifEmpty { session.dev("t3Session.items.tool") } }, "",
        ) {
            DevCode(item.text("input"))
            DevCode(item.text("output"))
        }
        "todo_list" -> {
            NessieText(session.dev("t3Session.items.steps"), role = NessieTextRole.Caption)
            item.rows("steps").forEach { step ->
                val mark = when (step.text("status")) {
                    "completed" -> "✓"
                    "in_progress", "running" -> "●"
                    else -> "○"
                }
                SelectionContainer { NessieText("$mark ${step.text("text")}") }
            }
        }
        "subagent" -> fold(title.ifEmpty { session.dev("t3Session.items.subagent") }, "") {
            if (item.text("prompt").isNotEmpty()) CardProse(session, item.text("prompt"))
            if (item.text("result").isNotEmpty()) CardProse(session, item.text("result"))
        }
        "approval_request", "user_input_request", "secret_request" -> {
            val request = item.text("requestId").ifBlank { id }
            if (kind == "secret_request") NessieNotice(devDetails(item.text("label"), item.text("reason")))
            else if (request in pending) DevT3Prompt(session, item, request, actions.busy == null) { body ->
                actions.submit(request, session.dev("t3Session.requests.failed")) {
                    if (!session.post("$path/respond", body).optBoolean("responded")) {
                        throw PageFailure("RESPONSE_REFUSED")
                    }
                    actions.refresh()
                }
            }
            else CardText(item.text("prompt"))
        }
        "error" -> NessieNotice(
            item.obj("failure").text("message").ifEmpty { session.dev("t3Session.items.errorFallback") },
            tone = NessieTone.Danger)
        "system_notice", "run_interrupt_request", "run_interrupt_result" ->
            if (item.text("message").isNotEmpty()) NessieText(item.text("message"), role = NessieTextRole.Caption)
        "compaction", "handoff" -> if (item.text("summary").isNotEmpty()) {
            fold(session.dev("t3Session.items.compaction"), "") { CardProse(session, item.text("summary")) }
        }
        "checkpoint" -> {
            val files = item.optJSONArray("files")?.length() ?: 0
            NessieText(
                if (files > 0) session.dev("t3Session.items.checkpointFiles", "count" to files)
                else session.dev("t3Session.items.checkpoint"),
                role = NessieTextRole.Caption)
        }
    }
}

@Composable
private fun DevCode(text: String) {
    if (text.isNotEmpty()) SelectionContainer { NessieText(text, role = NessieTextRole.Mono) }
}

/** A message of a T3 thread: a person's words as typed, the agent's drawn as Markdown, each copyable. */
@Composable
internal fun DevT3Message(
    session: PageSession, text: String, at: String, user: Boolean, meta: String, heading: String = "",
    channel: Boolean = false,
) {
    val author = session.dev(if (user) "chat.role.user" else "chat.role.assistant")
    val clipboard = LocalClipboardManager.current
    var copied by remember(text) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1_500L)
            copied = false
        }
    }
    val copy = {
        clipboard.setText(AnnotatedString(text))
        copied = true
    }
    if (channel) {
        NessieMessageRow(author, session.copy.date(at), avatar = { NessieAvatar(author) }, content = {
            if (user) SelectionContainer { NessieText(text) } else CardProse(session, text)
            if (text.isNotEmpty()) NessieButton(session.dev(if (copied) "t3Session.copied" else "t3Session.copy"),
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact, onClick = copy)
        })
        return
    }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (user) Alignment.End else Alignment.Start) {
        if (heading.isNotEmpty()) NessieText(heading, role = NessieTextRole.CaptionStrong)
        if (user) NessieBubble(isMine = true) {
            SelectionContainer { NessieText(text) }
        } else CardProse(session, text)
        Row(verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            val caption = devDetails(session.copy.clock(at), meta)
            if (caption.isNotEmpty()) NessieText(caption, Modifier.weight(1f, fill = false),
                role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            if (text.isNotEmpty()) NessiePressable(copy, Modifier.size(NessieSize.touchTarget),
                feedback = NessieFeedback.Fade, contentAlignment = Alignment.Center,
                label = session.dev(if (copied) "t3Session.copied" else "t3Session.copyMessage")) {
                NessieIcon(if (copied) NessieIconName.Check else NessieIconName.Copy,
                    size = NessieIconSize.Sm, color = NessieColorRole.InkMuted)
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
        val approval = item.text("type") == "approval_request"
        NessieCardHeader(session.dev(if (approval) "t3Session.requests.approvalTitle" else "t3Session.requests.questionTitle"))
        CardText(devDetails(item.text("prompt"), item.text("reason")))
        if (approval) {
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
                    NessieChoiceRow(
                        option.text("label"),
                        isSelected = value in current,
                        detail = option.text("description"),
                        kind = if (multi) NessieChoiceKind.Multiple else NessieChoiceKind.Single,
                        enabled = enabled,
                        onClick = {
                            answers[question.id] = when {
                                !multi -> listOf(value)
                                value in current -> current - value
                                else -> current + value
                            }
                        },
                    )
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
