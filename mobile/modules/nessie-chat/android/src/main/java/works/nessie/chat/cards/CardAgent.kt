package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CardAgent(card: ConversationCard) {
    val id = card.data("AgentCard").text("cardId")
    val path = "/api/v1/agents/agent-cards/${segment(id)}"
    val actions = rememberActions()
    val t = card.t
    val values = remember(id) { mutableStateMapOf<String, Any>() }
    val secrets = remember(id) { mutableStateMapOf<String, String>() }
    val ownAnswers = remember(id) { mutableStateMapOf<String, String>() }
    var issues by remember(id) { mutableStateOf(emptySet<String>()) }
    var confirm by remember(id) { mutableStateOf<JSONObject?>(null) }
    var settled by remember(id) { mutableStateOf(false) }
    // The one-time review token is remembered only while this card is on screen; it is never saved.
    var review by remember(id) { mutableStateOf<ExecutorReview?>(null) }
    review?.let { prepared ->
        CardExecutorReview(card, prepared) {
            review = null
            actions.refresh()
            card.refresh()
        }
    }
    CardRead(card, path, actions, twin = true) { wire ->
        val presenter = customerQuestionCard(t, wire.obj("data"))
        if (presenter.text("cardId") != id || presenter.text("messageId") != card.message.id ||
            presenter.text("threadId") != card.threadId) return@CardRead
        // A portrait being made announces nothing when it is done, so the card asks until it is.
        val generating = presenter.obj("portrait").text("outcome") == "pending"
        val watched = pageCanAcknowledge()
        LaunchedEffect(generating, watched) {
            while (generating && watched) {
                delay(3_000)
                actions.refresh()
            }
        }
        val status = presenter.text("status")
        if (status == "cancelled" && presenter.obj("service").text("key") == "mail") return@CardRead
        if (presenter.optJSONObject("supportReport") != null) {
            CardSupportReport(card, presenter, actions)
            return@CardRead
        }
        val editable = status == "open" && presenter.text("action") == "respond" && !settled
        val enabled = editable && actions.busy == null
        val resolved = presenter.obj("resolution").obj("values")
        val blocks = presenter.rows("blocks")
        fun current(block: JSONObject): Any? {
            val key = block.text("key")
            return (if (status == "resolved") resolved.opt(key) else values[key] ?: block.opt("default"))
                ?.takeUnless { it == JSONObject.NULL }
        }
        fun visible(block: JSONObject): Boolean {
            // An email's empty Cc and Bcc say nothing (`visibleAgentCardMailFields`).
            if (presenter.obj("service").text("key") == "mail" && block.text("type") == "input" &&
                block.text("key") in setOf("cc", "bcc") && !block.optBoolean("required") &&
                agentMailFieldEmpty(if (status == "open") block.opt("default") else current(block))
            ) return false
            val rule = block.optJSONObject("showWhen") ?: return true
            val actual = blocks.firstOrNull { it.text("key") == rule.text("field") }?.let(::current)
            return (if (actual is String) actual.trim() else actual ?: false) == rule.opt("equals")
        }
        fun press(action: JSONObject) {
            if (!enabled) return
            val key = action.text("key")
            val href = action.text("href")
            val submits = action.optBoolean("submits")
            val collects = action.optBoolean("collectsValues")
            val payload = cardJson("actionKey" to key)
            val invalid = mutableSetOf<String>()
            if (submits || collects) {
                val answers = JSONObject()
                val own = JSONObject()
                val sealed = JSONObject()
                blocks.filter(::visible).forEach { block ->
                    val name = block.text("key")
                    val value = current(block)
                    when (block.text("type")) {
                        "input" -> {
                            val answer = agentInputValue(block, value)
                            if (answer != null) answers.put(name, answer)
                            else if (value != null && value != "" || submits && block.optBoolean("required")) {
                                invalid.add(name)
                            }
                        }
                        "choice" -> {
                            val words = ownAnswers[name]?.trim().orEmpty()
                            val selected = value != null && value != "" && (value !is JSONArray || value.length() > 0)
                            if (selected) answers.put(name, value)
                            if (words.isNotEmpty()) own.put(name, words)
                            else if (!selected && submits) invalid.add(name)
                        }
                        "secret" -> if (submits) {
                            if (secrets[name].isNullOrBlank()) invalid.add(name) else sealed.put(name, secrets[name])
                        }
                    }
                }
                if (!presenter.isNull("portrait")) {
                    val style = values["portraitStyle"] as? String
                    val keys = when (style) {
                        "photo", "illustrated" ->
                            listOf("portraitStyle", "gender", "hairColour", "skinColour", "details")
                        "character" -> listOf("portraitStyle", "character")
                        else -> listOf("portraitStyle")
                    }
                    keys.forEach { field ->
                        (values[field] as? String)?.trim()?.takeIf(String::isNotEmpty)?.let { answers.put(field, it) }
                    }
                    if (submits && style.isNullOrEmpty()) invalid.add("portraitStyle")
                }
                payload.put("values", answers).put("ownAnswers", own)
                if (sealed.length() > 0) payload.put("secrets", sealed)
            }
            issues = invalid
            if (invalid.isNotEmpty()) return
            val failed = t("Could not complete this action. Check the details and try again.")
            val customer = presenter.optBoolean("clientsQuestion")
            actions.submitRecovering(key, { error ->
                agentRefusal(t, error) ?: customerQuestionRefusal(t, error).takeIf { customer } ?: failed
            }) {
                try {
                    val result = card.session.post("$path/respond", payload)
                    secrets.clear()
                    settled = result.text("status") in setOf("resolved", "cancelled", "expired")
                    val prepared = ExecutorReview.of(result)
                    if (prepared != null) {
                        review = prepared
                    } else if (cardAppPath(href) != null) {
                        card.session.open(cardQuery(href, "agentCard" to id))
                    }
                    card.refresh()
                } catch (failure: PageFailure) {
                    issues = failure.details?.cardStrings("fieldKeys")?.toSet().orEmpty()
                    throw failure
                } finally {
                    actions.refresh()
                }
            }
        }
        fun ask(action: JSONObject) {
            if (action.text("style") == "danger" || !action.isNull("confirm")) confirm = action else press(action)
        }
        // The card's only field is one single choice, so an option answers it (findQuickAnswerChoice).
        val fields = blocks.filter { it.text("type") in setOf("choice", "input", "secret") }
        val quick = presenter.rows("actions").firstOrNull { it.optBoolean("submits") && it.text("href").isBlank() }
            ?.takeIf { editable && fields.size == 1 && fields[0].text("type") == "choice" &&
                fields[0].text("mode") == "single" }
        val ownResolved = presenter.obj("resolution").obj("ownAnswers")
        CardProse(card.session, presenter.text("message"))
        NessieCard {
            val (badge, tone) = agentBadge(t, presenter)
            NessieCardHeader(agentTitle(t, presenter), eyebrow = presenter.obj("service").text("label")
                .ifBlank { null }, status = badge, tone = tone)
            CardText(presenter.text("subtitle"), NessieTextRole.Footnote, NessieColorRole.InkMuted)
            blocks.filter(::visible).forEach { block ->
                val name = block.text("key")
                key(name, block.text("type"), block.text("label")) {
                    if (block.text("type") == "portrait" && editable) CardPortrait(card, block, values, enabled)
                    else AgentBlock(
                        card, block, current(block), enabled, name in issues,
                        secrets[name].orEmpty(),
                        if (status == "resolved") ownResolved.text(name) else ownAnswers[name].orEmpty(),
                        open = status == "open", answer = quick?.let { action -> { ask(action) } },
                        set = { values[name] = it }, setSecret = { secrets[name] = it },
                        setOwn = { ownAnswers[name] = it; if (block.text("mode") == "single") values[name] = "" },
                        agent = presenter.text("agentName").ifBlank { t("The agent") },
                        secretProvided = presenter.obj("resolution").obj("secrets").text(name) == "provided",
                    )
                }
            }
            val login = presenter.obj("browserLogin")
            val channel = segment(login.text("channelId"))
            if (login.length() > 0) {
                val sites = login.rows("sites")
                if (sites.isNotEmpty()) CardText(t("Pages to sign in on"), NessieTextRole.BodyStrong)
                sites.forEach { NessieListRow(it.text("label"), subtitle = it.text("host")) }
                NessieText(t("You sign in yourself. %@ can’t see the screen or what you type while you have " +
                    "the controls.", presenter.text("agentName").ifBlank { t("The agent") }))
                CardText(t(if (login.text("session") == "team") "Saved in the team browser — every agent of this " +
                    "team can use this sign-in." else "Saved in your personal browser — only you and your own " +
                    "agents use it."), NessieTextRole.Footnote, NessieColorRole.InkMuted)
            }
            if (enabled && login.text("doorway") == "here" && channel.isNotEmpty()) {
                CardLink(card.session, t("Open computer"), "/channels/$channel/tools/browser?handoff=${segment(id)}")
            } else if (enabled && login.text("session") in setOf("personal", "team")) {
                NessieButton(t("Open computer"), onClick = {
                    actions.submit("browser", t("Could not open your browser. Try again.")) {
                        val user = segment(card.session.route.user)
                        if (user.isEmpty()) throw PageFailure("MISSING_VIEWER")
                        val room = card.session.post("/api/v1/messaging/dm/$user", JSONObject())
                        val next = segment(room.id)
                        if (next.isEmpty()) throw PageFailure("MISSING_DM")
                        card.session.open("/channels/$next/tools/browser?session=${login.text("session")}")
                    }
                })
            }
            CardReceipt(card, presenter)
            presenter.rows("actions").filter { it !== quick }.forEach { action ->
                val href = action.text("href")
                if (href.isNotBlank() && !action.optBoolean("submits") && !action.optBoolean("collectsValues")) {
                    if (editable) cardAppPath(href)?.let { CardLink(card.session, action.text("label"), it) }
                } else if (editable) {
                    val style = action.text("style")
                    val portrait = !presenter.isNull("portrait")
                    val unchosen = portrait && action.optBoolean("submits") && values["portraitStyle"] == null
                    val label = if (!portrait) action.text("label")
                        else t(if (action.optBoolean("submits")) "Generate avatar" else "Use default")
                    NessieButton(label, enabled = enabled && !unchosen, destructive = style == "danger",
                        variant = if (style == "primary") NessieButtonVariant.Primary
                            else NessieButtonVariant.Secondary,
                        onClick = { ask(action) })
                    val preparedCaption = action.text("preparedCaption")
                    if (preparedCaption.isNotBlank()) {
                        CardText(preparedCaption, NessieTextRole.Footnote, NessieColorRole.InkMuted)
                    }
                }
            }
        }
        confirm?.let { action ->
            val confirmation = action.obj("confirm")
            NessieConfirm(isPresented = true, title = confirmation.text("title").ifBlank { action.text("label") },
                message = confirmation.text("message").ifBlank { null }, confirmTitle = action.text("label"),
                cancelTitle = t("Cancel"), destructive = action.text("style") == "danger",
                onDismiss = { confirm = null }, onConfirm = { press(action) })
        }
    }
}

private fun agentMailFieldEmpty(value: Any?): Boolean = when (value) {
    null, JSONObject.NULL -> true
    is JSONArray -> value.cardStrings().all(String::isBlank)
    else -> value.toString().isBlank()
}

private fun agentInputValue(block: JSONObject, value: Any?): Any? {
    if (value == null || value == "") return null
    return when (block.text("input")) {
        "checkbox" -> value as? Boolean
        "number" -> value.toString().replace(',', '.').toDoubleOrNull()?.takeIf(Double::isFinite)
        "date" -> value.toString().takeIf { date ->
            Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}").matches(date) && runCatching {
                java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT).apply { isLenient = false }.parse(date)
            }.getOrNull() != null
        }
        "select" -> value.takeIf { selected -> block.rows("options").any { it.opt("value") == selected } }
        else -> (if (value is JSONArray) value.cardStrings().joinToString(", ") else value as? String)
            ?.takeIf { it.length <= block.optInt("maxLength", 500).coerceAtLeast(1) }
    }
}
