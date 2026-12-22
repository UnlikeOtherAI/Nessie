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
                if (!presenter.isNull("portrait")) {
                    val style = values["portraitStyle"] as? String
                    val keys = when (style) {
                        "photo", "illustrated" -> listOf("portraitStyle", "gender", "hairColour", "skinColour", "details")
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
        CardText(presenter.text("message"))
        NessieCard {
            val badge = when (status) {
                "resolved" -> t("Completed")
                "expired" -> t("Expired")
                "cancelled" -> t("Cancelled")
                else -> null
            }
            NessieCardHeader(presenter.text("title").ifBlank { presenter.text("agentName") }, status = badge)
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
                    )
                }
            }
            val login = presenter.obj("browserLogin")
            val channel = segment(login.text("channelId"))
            if (login.length() > 0) {
                login.rows("sites").forEach { NessieListRow(it.text("label"), subtitle = it.text("host")) }
                NessieText(t("You sign in yourself. %@ can’t see the screen or what you type while you have the controls.",
                    presenter.text("agentName").ifBlank { t("The agent") }))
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
                    NessieButton(action.text("label"), enabled = enabled, destructive = style == "danger",
                        variant = if (style == "primary") NessieButtonVariant.Primary else NessieButtonVariant.Secondary,
                        onClick = { ask(action) })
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

/** Who still has to answer, or who did. */
@Composable
private fun CardReceipt(card: ConversationCard, presenter: JSONObject) {
    val waiting = presenter.cardStrings("waitingFor").filter(String::isNotBlank).joinToString(", ")
    val receipt = presenter.obj("chatAnswer").takeIf { it.length() > 0 } ?: presenter.obj("resolution")
    val words = if (presenter.text("status") == "open") {
        if (presenter.text("action") == "none" && waiting.isNotEmpty()) card.t("Waiting for %@", waiting) else ""
    } else listOf(receipt.text("actionLabel"), receipt.text("byName")).filter(String::isNotBlank).joinToString(" · ")
    CardText(words, NessieTextRole.Footnote, NessieColorRole.InkMuted)
}

@Composable
private fun CardPortrait(card: ConversationCard, block: JSONObject, values: MutableMap<String, Any>, enabled: Boolean) {
    val t = card.t
    val style = values["portraitStyle"] as? String ?: ""
    val styleLabels = mapOf(
        "photo" to "Real person", "illustrated" to "Illustrated person", "character" to "Character",
        "abstract" to "Abstract", "house" to "House style",
    )
    if (block.optBoolean("locked")) NessieNotice(t("Your organisation or team sets this portrait style."))
    DevChoice(t("Choose a style"), style,
        block.cardStrings("styles").map { it to t(styleLabels[it] ?: it) }, enabled) { values["portraitStyle"] = it }
    if (style == "photo" || style == "illustrated") {
        val fields = mapOf(
            "gender" to ("Gender" to mapOf("woman" to "Woman", "man" to "Man", "nonBinary" to "Non-binary")),
            "hairColour" to ("Hair colour" to mapOf("black" to "Black", "darkBrown" to "Dark brown",
                "lightBrown" to "Light brown", "blond" to "Blond", "auburn" to "Auburn", "red" to "Red",
                "grey" to "Grey", "white" to "White", "noHair" to "No hair", "other" to "Another colour")),
            "skinColour" to ("Skin colour" to mapOf("veryLight" to "Very light", "light" to "Light",
                "lightMedium" to "Light-medium", "medium" to "Medium", "mediumDark" to "Medium-dark",
                "dark" to "Dark", "deep" to "Deep")),
        )
        fields.forEach { (key, field) ->
            DevChoice(t(field.first), values[key] as? String ?: "",
                listOf("" to t("No preference")) + field.second.map { it.key to t(it.value) }, enabled) {
                values[key] = it
            }
        }
        NessieTextField(values["details"] as? String ?: "", { values["details"] = it },
            t("Anything specific? (optional)"), enabled = enabled, maxLength = 300)
    } else if (style == "character") {
        NessieTextField(values["character"] as? String ?: "", { values["character"] = it },
            t("Character"), enabled = enabled, maxLength = 120)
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
    secret: String, own: String, open: Boolean, answer: (() -> Unit)?,
    set: (Any) -> Unit, setSecret: (String) -> Unit, setOwn: (String) -> Unit,
) {
    val label = block.text("label")
    val t = card.t
    when (block.text("type")) {
        "text" -> CardText(block.text("markdown"))
        "fields" -> block.rows("items").forEach {
            NessieListRow(title = it.text("label"), subtitle = it.cardScalar("value"))
        }
        "chips" -> {
            CardText(label)
            CardText(block.cardStrings("items").joinToString(" · "))
        }
        "details" -> {
            var expanded by remember { mutableStateOf(false) }
            NessieButton(block.text("summary"), onClick = { expanded = !expanded })
            if (expanded) block.rows("blocks").forEach { child ->
                AgentBlock(card, child, child.opt("default"), false, false, "", "", open, null, {}, {}, {})
            }
        }
        "link" -> CardLink(card.session, label, block.text("href"))
        "image" -> {
            val id = segment(block.text("attachmentId"))
            if (id.isNotBlank()) {
                val actions = rememberActions()
                val name = block.text("alt").ifBlank { t("Open") }
                CardDownload(card, actions, name, "/api/attachments/$id", name)
                actions.error?.let { NessieErrorState(it) }
            } else CardText(block.text("alt"))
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
            CardText(label, NessieTextRole.BodyStrong)
            val selected = if (value is JSONArray) value.cardStrings() else listOfNotNull(value as? String)
            val multiple = block.text("mode") == "multiple"
            // Once it is settled, only what was chosen is left to read.
            block.rows("options").filter { open || it.text("value") in selected }.forEach { option ->
                val key = option.text("value")
                NessieChoiceRow(
                    title = option.text("label"), isSelected = key in selected,
                    detail = option.text("description").ifBlank { null },
                    kind = if (multiple) NessieChoiceKind.Multiple else NessieChoiceKind.Single,
                    onClick = {
                        if (enabled) {
                            if (multiple) set(JSONArray(if (key in selected) selected - key else selected + key))
                            else {
                                setOwn("")
                                set(key)
                                answer?.invoke()
                            }
                        }
                    },
                )
            }
            if (!open) CardText(own)
            else if (enabled && block.opt("allowOwnAnswer") != false) {
                NessieTextField(own, setOwn, t("Your own answer"), maxLength = 500)
                if (answer != null && own.isNotBlank()) NessieButton(t("Send"), onClick = answer)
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
