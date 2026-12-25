package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** One card's typed and chosen answers. */
private class DevAnswerDraft {
    var secret by mutableStateOf("")
    /** Which of several questions is on screen for the person who answers them. */
    var step by mutableStateOf(0)
    val selected = mutableStateMapOf<String, List<String>>()
    val custom = mutableStateMapOf<String, String>()

    /** The chosen option labels, then the person's own words. */
    fun values(question: JSONObject): List<String> {
        val own = custom[question.id].orEmpty()
        if (question.optBoolean("secret")) return if (own.isBlank()) emptyList() else listOf(own)
        val takesOwn = question.optBoolean("allowCustomAnswer") || question.rows("options").isEmpty()
        val typed = if (takesOwn && own.isNotBlank()) listOf(own.trim()) else emptyList()
        return selected[question.id].orEmpty() + typed
    }

    fun choose(label: String, question: JSONObject) {
        val current = selected[question.id].orEmpty()
        if (!question.optBoolean("multiSelect")) {
            custom.remove(question.id)
            selected[question.id] = listOf(label)
        } else selected[question.id] = if (label in current) current - label else current + label
    }
}

/**
 * One request: what is asked and by whom, and a footer that says who may answer. The owner gets the buttons, a shared
 * viewer reads, and a request held by the session's own client says to answer it there. A settled card keeps only its
 * title and what happened. Ported from the web's ExecutorSession*Card.tsx.
 */
@Composable
internal fun DevSessionRequestCard(context: DevSessionContext, request: JSONObject) {
    val session = context.session
    val id = request.id
    val kind = request.text("kind")
    val status = request.text("status")
    val pending = status == "pending"
    val answerable = request.optBoolean("answerable")
    val action = context.model.card(id)
    val answering = action.busy || action.unconfirmed || action.state == "accepted"
    val draft = remember(id) { DevAnswerDraft() }
    val params = arrayOf<Pair<String, Any?>>(
        "computer" to context.computer, "program" to context.program, "destination" to request.text("destination"),
        "envName" to request.text("envName"), "tool" to request.text("tool"),
    )
    fun say(key: String) = session.dev(key, *params)

    fun send(local: String, answer: JSONObject, masked: Set<String> = emptySet()) {
        context.model.answered[id] = local
        action.onRefused = {
            context.model.answered[id] = "refused"
            context.refresh()
        }
        val body = cardJson("id" to UUID.randomUUID().toString(), "kind" to "answer", "answer" to answer)
        action.submit(session, context.base, body, masked)
    }

    @Composable
    fun decisionButton(decision: String) {
        NessieButton(say(DevRequests.decisionKey(decision, kind)), enabled = context.online,
            variant = if (decision == "accept") NessieButtonVariant.Primary else NessieButtonVariant.Secondary,
            onClick = {
                draft.secret = ""
                send(decision, cardJson("requestId" to id, "decision" to decision))
            })
    }

    LaunchedEffect(action.settledId) { if (action.settledId.isNotEmpty()) context.refresh() }
    NessieCard {
        val (pill, tone) = when {
            status == "answered" -> "answered" to NessieTone.Success
            !pending -> status to NessieTone.Neutral
            !answerable -> "elsewhere" to NessieTone.Neutral
            action.busy -> "sending" to NessieTone.Info
            action.state == "accepted" -> "sent" to NessieTone.Info
            context.canInteract -> "needsYou" to NessieTone.Warning
            else -> "waiting" to NessieTone.Info
        }
        NessieCardHeader(request.text("title"), status = say("request.pill.$pill"), tone = tone)
        if (pending) {
            CardText(say("request.asks.$kind"), color = NessieColorRole.InkMuted)
            DevRequestContent(context, request, draft, answering, action.busy, params)
        }
        // A shared viewer is told once, under the conversation, that only the owner answers.
        if (!(pending && answerable && !context.canInteract)) when {
            !pending -> CardText(say("request.settled." +
                DevRequests.settledKey(request, context.model.answered[id])), color = NessieColorRole.InkMuted)
            !answerable -> {
                val where = if (kind in DevRequests.approvalKinds) "approval" else "answer"
                CardText(say("request.elsewhere.$where"), color = NessieColorRole.InkMuted)
            }
            !answering -> {
                when (kind) {
                    "question" -> {
                        val questions = request.rows("questions")
                        val current = draft.step.coerceIn(0, (questions.size - 1).coerceAtLeast(0))
                        if (questions.size > 1) {
                            NessieButton(say("request.question.previous"), enabled = current > 0,
                                onClick = { draft.step = current - 1 })
                        }
                        if (current < questions.size - 1) {
                            NessieButton(say("request.question.next"), variant = NessieButtonVariant.Primary,
                                enabled = draft.values(questions[current]).isNotEmpty(),
                                onClick = { draft.step = current + 1 })
                        } else NessieButton(say("request.question.submit"), variant = NessieButtonVariant.Primary,
                            enabled = context.online && questions.all { draft.values(it).isNotEmpty() }, onClick = {
                                val answers = JSONArray(questions.map {
                                    cardJson("questionId" to it.id, "values" to JSONArray(draft.values(it)))
                                })
                                val masked = questions.filter { it.optBoolean("secret") }.map { it.id }.toSet()
                                masked.forEach { draft.custom.remove(it) }
                                send("answers", cardJson("requestId" to id, "answers" to answers), masked)
                            })
                        request.cardStrings("decisions").filter { it == "decline" || it == "cancel" }
                            .forEach { decisionButton(it) }
                    }
                    "secret" -> {
                        val save = if (request.text("destination").isEmpty()) "send" else "save"
                        NessieButton(say("request.secret.$save"), variant = NessieButtonVariant.Primary,
                            enabled = context.online && draft.secret.isNotEmpty(), onClick = {
                                val value = draft.secret
                                draft.secret = ""
                                send("secret", cardJson("requestId" to id, "secret" to value))
                            })
                        decisionButton("decline")
                    }
                    else -> DevRequests.decisions(request).forEach { decisionButton(it) }
                }
                if (!context.online) CardText(say("request.offline"), color = NessieColorRole.InkMuted)
            }
        }
        if (action.submitted != null && (pending || action.refused != null)) {
            DevSessionDelivery(session, context.base, action,
                describe = { say("request.delivery.$it") },
                describeRefusal = { say("request.refusal." + DevRequests.refusalKey(it)) })
        }
    }
}

@Composable
private fun DevRequestContent(
    context: DevSessionContext, request: JSONObject, draft: DevAnswerDraft, answering: Boolean, busy: Boolean,
    params: Array<Pair<String, Any?>>,
) {
    val session = context.session
    fun say(key: String, vararg extra: Pair<String, Any?>) = session.dev(key, *params, *extra)
    var showsDiff by remember(request.id) { mutableStateOf(false) }
    val answers = context.canInteract && request.optBoolean("answerable")
    CardText(request.text("justification"))
    when (request.text("kind")) {
        "command" -> if (request.text("command").isNotEmpty()) {
            NessieCodeBlock(request.text("command"))
            if (request.text("cwd").isNotEmpty()) {
                CardText(say("request.command.folder", "folder" to request.text("cwd")),
                    color = NessieColorRole.InkMuted)
            }
        }
        "file_change" -> {
            request.rows("files").forEach {
                NessieListRow(it.text("path"), subtitle = say("request.files." + it.text("change")), titleLines = 6)
            }
            if (request.text("diff").isNotEmpty()) {
                NessieDisclosure(say("request.files.diff"), showsDiff, { showsDiff = it }) {
                    NessieCodeBlock(request.text("diff"))
                }
            }
        }
        "permission" -> if (request.text("input").isNotEmpty()) NessieCodeBlock(request.text("input"))
        "question" -> {
            val questions = request.rows("questions")
            // Whoever answers is asked one question at a time; a reader who cannot sees them all.
            val current = draft.step.coerceIn(0, (questions.size - 1).coerceAtLeast(0))
            questions.forEachIndexed { index, question ->
                if (answers && index != current) return@forEachIndexed
                val progress = if (questions.size < 2) "" else
                    say("request.question.progress", "index" to index + 1, "count" to questions.size)
                CardText(devDetails(progress, question.text("header")), color = NessieColorRole.InkMuted)
                CardText(question.text("question"))
                if (!answers) {
                    question.rows("options").forEach {
                        CardText("• " + it.text("label"), color = NessieColorRole.InkMuted)
                    }
                } else {
                    val secret = question.optBoolean("secret")
                    val options = if (secret) emptyList() else question.rows("options")
                    options.forEach { option ->
                        val label = option.text("label")
                        NessieChoiceRow(label, isSelected = label in draft.selected[question.id].orEmpty(),
                            detail = option.text("description").ifEmpty { null },
                            onClick = { if (!busy) draft.choose(label, question) })
                    }
                    if (secret) SecretOnScreen(!draft.custom[question.id].isNullOrEmpty())
                    if (secret || question.optBoolean("allowCustomAnswer") || options.isEmpty()) {
                        NessieTextField(draft.custom[question.id].orEmpty(), {
                            draft.custom[question.id] = it
                            if (!question.optBoolean("multiSelect") && it.isNotEmpty()) {
                                draft.selected.remove(question.id)
                            }
                        }, say("t3Session.requests.answerPlaceholder"), isSecure = secret, enabled = !busy)
                        if (secret) CardText(say("request.question.secretHelp"), color = NessieColorRole.InkMuted)
                    }
                }
            }
        }
        "secret" -> {
            val key = when {
                request.text("destination").isEmpty() -> "whereComputer"
                request.text("envName").isEmpty() -> "where"
                else -> "whereEnv"
            }
            val name = request.text("secretName")
            if (answers && !answering) {
                SecretOnScreen(draft.secret.isNotEmpty())
                NessieTextField(draft.secret, { draft.secret = it }, name.ifEmpty { request.text("title") },
                    isSecure = true, enabled = context.online)
                CardText(say("request.secret.$key"), color = NessieColorRole.InkMuted)
            } else CardText(devDetails(name, say("request.secret.$key")), color = NessieColorRole.InkMuted)
        }
    }
}
