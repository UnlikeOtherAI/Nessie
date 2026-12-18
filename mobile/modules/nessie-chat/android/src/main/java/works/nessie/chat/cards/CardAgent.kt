package works.nessie.chat

import androidx.compose.runtime.*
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
    CardRead(card, path, actions, twin = true) { wire ->
        val presenter = wire.obj("data")
        if (presenter.text("cardId") != id || presenter.text("messageId") != card.message.id ||
            presenter.text("threadId") != card.threadId) return@CardRead
        val status = presenter.text("status")
        if (status == "cancelled" && presenter.obj("service").text("key") == "mail") return@CardRead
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
                payload.put("values", answers).put("ownAnswers", own)
                if (sealed.length() > 0) payload.put("secrets", sealed)
            }
            issues = invalid
            if (invalid.isNotEmpty()) return
            actions.submit(key, t("Could not complete this action. Check the details and try again.")) {
                try {
                    val result = card.session.post("$path/respond", payload)
                    secrets.clear()
                    settled = result.text("status") in setOf("resolved", "cancelled", "expired")
                    val review = result.obj("executorReview")
                    val token = review.text("confirmationToken")
                    val access = review.text("accessChangeId")
                    val promotion = review.text("promotionId")
                    val reviewTarget = when {
                        token.isBlank() -> ""
                        access.isNotBlank() -> "/admin/computers?accessChange=${segment(access)}"
                        promotion.isNotBlank() -> "/admin/computers?promotion=${segment(promotion)}"
                        else -> ""
                    }
                    if (reviewTarget.isNotEmpty()) {
                        card.session.open("$reviewTarget#confirmationToken=${android.net.Uri.encode(token)}")
                    } else if (href.startsWith("/") && !href.startsWith("//")) {
                        card.session.open(cardQuery(href, "card" to id))
                    }
                    card.refresh()
                } catch (failure: PageFailure) {
                    issues = failure.detail?.cardStrings("fieldKeys")?.toSet().orEmpty()
                    throw failure
                } finally {
                    actions.refresh()
                }
            }
        }
        NessieCard {
            val badge = when (status) {
                "resolved" -> t("Completed")
                "expired" -> t("Expired")
                "cancelled" -> t("Cancelled")
                else -> null
            }
            NessieCardHeader(presenter.text("title").ifBlank { presenter.text("agentName") }, status = badge)
            CardText(presenter.text("summary"))
            blocks.filter(::visible).forEach { block ->
                val name = block.text("key")
                key(name, block.text("type"), block.text("label")) {
                    AgentBlock(
                        card, block, current(block), enabled, name in issues,
                        secrets[name].orEmpty(), ownAnswers[name].orEmpty(),
                        set = { values[name] = it }, setSecret = { secrets[name] = it },
                        setOwn = { ownAnswers[name] = it; if (block.text("mode") == "single") values[name] = "" },
                    )
                }
            }
            val login = presenter.obj("browserLogin")
            val channel = segment(login.text("channelId"))
            if (enabled && login.text("doorway") == "here" && channel.isNotEmpty()) {
                CardLink(card.session, t("Open computer"), "/channels/$channel/tools/browser?handoff=${segment(id)}")
            }
            presenter.rows("actions").forEach { action ->
                val href = action.text("href")
                if (href.isNotBlank() && !action.optBoolean("submits") && !action.optBoolean("collectsValues")) {
                    if (editable) CardLink(card.session, action.text("label"), href)
                } else if (editable) {
                    NessieButton(action.text("label"), enabled = enabled, onClick = {
                        if (!action.isNull("confirm")) confirm = action else press(action)
                    })
                }
            }
        }
        confirm?.let { action ->
            val confirmation = action.obj("confirm")
            NessieConfirm(isPresented = true, title = confirmation.text("title").ifBlank { action.text("label") },
                message = confirmation.text("message").ifBlank { null }, confirmTitle = action.text("label"),
                cancelTitle = t("Cancel"), destructive = action.text("variant") == "destructive",
                onDismiss = { confirm = null }, onConfirm = { press(action) })
        }
    }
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

@Composable
private fun AgentBlock(
    card: ConversationCard, block: JSONObject, value: Any?, enabled: Boolean, invalid: Boolean,
    secret: String, own: String, set: (Any) -> Unit, setSecret: (String) -> Unit, setOwn: (String) -> Unit,
) {
    val label = block.text("label")
    val t = card.t
    when (block.text("type")) {
        "text" -> CardText(block.text("markdown"))
        "fields" -> block.rows("items").forEach {
            NessieListRow(title = it.text("label"), subtitle = it.cardScalar("value"))
        }
        "chips" -> block.cardStrings("items").forEach { CardText(it) }
        "details" -> {
            var expanded by remember { mutableStateOf(false) }
            NessieButton(block.text("summary"), onClick = { expanded = !expanded })
            if (expanded) block.rows("blocks").forEach { child ->
                AgentBlock(card, child, child.opt("default"), false, false, "", "", {}, {}, {})
            }
        }
        "link" -> CardLink(card.session, label, block.text("href"))
        "image" -> {
            CardText(block.text("alt"))
            CardText(block.text("caption"))
        }
        "diagram" -> {
            block.rows("nodes").forEach { CardText(it.text("label")) }
            block.rows("edges").forEach { CardText(it.text("label")) }
        }
        "secret" -> if (enabled) {
            NessieTextField(secret, setSecret, label, isSecure = true, hasError = invalid)
            CardText(block.text("help"))
        }
        "choice" -> {
            CardText(label)
            val selected = if (value is JSONArray) value.cardStrings() else listOfNotNull(value as? String)
            block.rows("options").forEach { option ->
                val key = option.text("value")
                NessieChoiceRow(title = option.text("label"), isSelected = key in selected, onClick = {
                    if (enabled) {
                        if (block.text("mode") == "multiple") {
                            set(JSONArray(if (key in selected) selected - key else selected + key))
                        } else set(key)
                    }
                })
            }
            if (enabled && block.opt("allowOwnAnswer") != false) {
                NessieTextField(own, setOwn, t("Your own answer"), maxLength = 500)
            }
        }
        "input" -> {
            val input = block.text("input")
            val text = when (value) {
                is JSONArray -> value.cardStrings().joinToString(", ")
                null -> ""
                else -> value.toString()
            }
            when (input) {
                "checkbox" -> NessieSwitchRow(title = label, value = value == true, onChange = { set(it) },
                    lockedReason = if (enabled) null else label)
                "select" -> {
                    CardText(label)
                    block.rows("options").forEach { option ->
                        NessieChoiceRow(title = option.text("label"), isSelected = option.opt("value") == value,
                            onClick = { if (enabled) option.opt("value")?.let(set) })
                    }
                }
                "textarea" -> {
                    CardText(label)
                    NessieTextArea(text, { set(it) }, block.text("placeholder").ifBlank { label },
                        enabled = enabled, hasError = invalid)
                }
                else -> NessieTextField(text, { set(it) }, label, enabled = enabled, hasError = invalid,
                    maxLength = block.optInt("maxLength", 500).coerceAtLeast(1))
            }
            CardText(block.text("help"))
        }
    }
    if (invalid) NessieNotice(t("Check this field."), tone = NessieTone.Danger)
}
