package works.nessie.chat

import works.nessie.ui.NessieTone

// The fields of a trigger that waits for an event or an email (`TriggerEvent.tsx`, `TriggerEmail.tsx`).

private const val EMAIL = "email_received"

internal fun AutoLines.eventFields(model: AutoTriggerModel) {
    val event = model.event
    if (model.creating && !model.form.workflow) {
        val offered = buildList {
            add(EMAIL to adminText("triggers.emailReceived.label"))
            if (model.catalogueOffered) AutoTriggerEvent.all.forEach { add(it.name to it.label(session)) }
            add(AutoTriggerForm.OPEN_EVENT to adminText("triggers.fields.internalEventOpen"))
        }
        val chosen = if (model.isEmail) EMAIL else event?.name ?: AutoTriggerForm.OPEN_EVENT
        select("event", adminText("triggers.fields.internalEvent"), chosen, offered) { next ->
            model.change {
                it.copy(email = if (next == EMAIL) AutoEmailForm() else null, values = autoObject(),
                    event = if (next == EMAIL) AutoTriggerForm.OPEN_EVENT else next)
            }
        }
    } else if (event != null) {
        row("event", adminText("triggers.fields.internalEvent"), event.label(session))
    }
    refused(model, "event")
    if (model.isEmail) return emailFields(model)
    if (event == null) return openEventFields(model)
    notice("event-description", event.about(session))
    when (event.name) {
        "social.page_comment" -> commentFields(model)
        "board.issue_arrived" -> issueFields(model)
        "clients.support_triage" -> supportFields(model)
    }
    instructionFields(model, event)
}

private fun AutoLines.openEventFields(model: AutoTriggerModel) {
    val form = model.form
    notice("open-event", adminText("triggers.fields.eventIntro"))
    if (!form.workflow) {
        field("prompt", adminText("triggers.fields.instructions"), form.prompt, area = true,
            detail = adminText("triggers.fields.instructionsHelp")) { text ->
            model.change(typed = true) { it.copy(prompt = text) }
        }
    }
    field("events", adminText("triggers.fields.eventNames"), form.events, area = true, verbatim = true,
        placeholder = "task.state_changed\nworkflow.completed", detail = adminText("triggers.fields.onePerLine")) {
        text -> model.change(typed = true) { it.copy(events = text) }
    }
    field("filter", adminText("triggers.fields.eventFilterJson"), form.filter, area = true, verbatim = true,
        placeholder = "{\"status\": \"failed\"}", detail = adminText("triggers.fields.eventFilterHelp")) { text ->
        model.change(typed = true) { it.copy(filter = text) }
    }
}

// MARK: Catalogue events

private fun AutoTriggerModel.value(key: String): String = form.values[key].text

private fun AutoTriggerModel.put(vararg values: Pair<String, String>) = change { form ->
    var next = form.values
    for ((key, value) in values) next = next.setting(key, value)
    form.copy(values = next)
}

private fun AutoLines.instructionFields(model: AutoTriggerModel, event: AutoTriggerEvent) {
    val issue = event.name == "board.issue_arrived"
    // The mode is always posted: what a person sees chosen is what the trigger holds.
    val comment = event.name == "social.page_comment"
    for (name in listOf("mode", "endpointId", "projectId", "boardId", "sourceId")) refused(model, name)
    field("instructions", adminText("triggers.fields.instructions"),
        model.form.values["instructions"]["general"].text, area = true,
        placeholder = when {
            issue -> adminText("triggers.fields.issueInstructionsExample")
            event.name == "clients.support_triage" -> adminText("triggers.support.example")
            else -> ""
        },
        detail = if (issue) adminText("triggers.fields.issueInstructionsHelp")
            else adminText("triggers.fields.instructionsHelp"),
        error = model.errors["instructions"]) { text ->
        model.change(typed = true) { form ->
            val settled = if (comment && form.values["mode"].isNull) form.values.setting("mode", "suggest")
                else form.values
            val said = if (text.isBlank()) null else autoObject("general" to text)
            form.copy(values = settled.setting("instructions", said))
        }
    }
}

private val COMMENTED = mapOf("facebook" to "Facebook", "instagram" to "Instagram")

private fun AutoLines.commentFields(model: AutoTriggerModel) {
    val answer = model.endpoints.value(model.endpointsPath)
    val rows = answer?.get("endpoints")?.items.orEmpty().filter {
        it["canManageAgents"].yes && it["provider"].text in COMMENTED
    }
    val (open, closed) = rows.partition { it["commentsAllowed"].yes }
    val mode = if (model.value("mode") == "automatic") "automatic" else "suggest"
    fun provider(row: AutoValue) = COMMENTED[row["provider"].text].orEmpty()
    select("endpoint", adminText("triggers.fields.channel"), model.value("endpointId"), open.map {
        it.id to adminText("triggers.fields.commentChannelOption",
            "label" to it["label"].text, "provider" to provider(it))
    }, adminText("triggers.fields.commentChannelPlaceholder")) { id ->
        model.put("mode" to mode, "endpointId" to id)
    }
    for (row in closed) {
        notice("reconnect-" + row.id, adminText("triggers.fields.commentChannelNeedsReconnect",
            "label" to row["label"].text, "provider" to provider(row)), NessieTone.Warning)
    }
    notice("comment-help", if (answer != null && rows.isEmpty()) adminText("triggers.fields.commentChannelNone")
        else adminText("triggers.fields.commentChannelHelp"))
    select("comment-mode", adminText("triggers.fields.mode"), mode, listOf(
        "suggest" to adminText("triggers.fields.modeSuggest"),
        "automatic" to adminText("triggers.fields.modeAutomatic"))) { next -> model.put("mode" to next) }
    notice("mode-help", if (mode == "suggest") adminText("triggers.fields.commentModeSuggestHelp")
        else adminText("triggers.fields.commentModeAutomaticHelp"))
}

private fun AutoLines.projectChoice(model: AutoTriggerModel, alsoClears: String) = select(
    "project", adminText("triggers.fields.issueProject"), model.value("projectId"),
    autoChoices(model.registry.projects), adminText("triggers.fields.issueProjectPlaceholder")) { id ->
    model.put("projectId" to id, alsoClears to "")
}

private fun AutoLines.openBoard(model: AutoTriggerModel) =
    button("open-board", adminText("triggers.fields.issueOpenBoard")) {
        session.open("/projects/" + segment(model.value("projectId")) + "/board")
    }

private fun AutoLines.issueFields(model: AutoTriggerModel) {
    val writable = model.sources.rows(model.sourcesPath).filter {
        it["provider"].text == "github" && it["writeMode"].text == "read_write" &&
            it["healthState"].text != "paused" && it["container"]["kind"].text == "repository"
    }
    val none = model.sources.value(model.sourcesPath) != null && writable.isEmpty()
    projectChoice(model, "sourceId")
    select("source", adminText("triggers.fields.issueSource"), model.value("sourceId"), autoChoices(writable),
        adminText("triggers.fields.issueSourcePlaceholder")) { id -> model.put("sourceId" to id) }
    notice("source-help", if (none) adminText("triggers.fields.issueSourceNone")
        else adminText("triggers.fields.issueArrivalHelp"))
    if (none) openBoard(model)
}

private fun AutoLines.supportFields(model: AutoTriggerModel) {
    val answer = model.endpoints.value(model.endpointsPath)
    val rows = answer?.get("endpoints")?.items.orEmpty().filter {
        it["canManageAgents"].yes && it["status"].text == "active" && it["audience"].text != "personal"
    }
    val native = model.boardRows.filter { it["managedSourceId"].text.isEmpty() }
    val none = model.boards.value(model.boardsPath) != null && native.isEmpty()
    select("endpoint", adminText("triggers.fields.channel"), model.value("endpointId"),
        rows.map { it.id to it["label"].text }, adminText("triggers.support.chooseChannel")) { id ->
        model.put("endpointId" to id)
    }
    notice("channel-info", if (answer != null && rows.isEmpty()) adminText("triggers.support.noChannel")
        else adminText("triggers.support.channelHelp"))
    projectChoice(model, "boardId")
    select("board", adminText("triggers.ticket.board"), model.value("boardId"), autoChoices(native),
        adminText("triggers.support.chooseBoard")) { id -> model.put("boardId" to id) }
    notice("board-info", if (none) adminText("triggers.support.noBoard")
        else adminText("triggers.support.boardHelp"))
    if (none) openBoard(model)
}

// MARK: Email

private fun AutoTriggerModel.email(edit: (AutoEmailForm) -> AutoEmailForm) =
    change { form -> form.copy(email = form.email?.let(edit)) }

private fun AutoLines.behaviors(model: AutoTriggerModel, choice: AutoValue?): List<Pair<String, String>> = buildList {
    val creating = model.creating
    add("review" to adminText("triggers.emailReceived.review"))
    if (!creating || choice != null && (model.assistant || choice["clientsEndpointId"].text.isNotEmpty())) {
        add("draft" to adminText("triggers.emailReceived.draft"))
    }
    if (model.assistant && (!creating || choice?.get("automaticReplyEligible")?.yes == true)) {
        add("automatic" to adminText("triggers.emailReceived.automatic"))
    }
}

private fun AutoLines.emailFields(model: AutoTriggerModel) {
    val now = model.form.email ?: return
    val choice = model.mailbox
    notice("email-intro", adminText("triggers.emailReceived.intro", "name" to model.agentName))
    mailboxFields(model, choice)
    answerFields(model, now, choice)
    if (choice != null && model.creating && !model.clientsEmail && !choice["readerEligible"].yes) {
        notice("blocked", adminText("triggers.emailReceived.readAccessRequired"), NessieTone.Danger)
        button("access-link", adminText("triggers.emailReceived.openAccountAccess")) {
            session.open(AutoEmailForm.settings(choice))
        }
    }
    if (model.clientsEmail) {
        notice("clients-info", adminText("triggers.emailReceived.clientsInstructions"))
        button("clients-link", adminText("triggers.emailReceived.instructionsLink")) {
            session.open("/admin/agents/" + segment(model.form.agentId) + "?tab=instructions")
        }
    } else {
        field("email-prompt", adminText("triggers.fields.instructions"), model.form.prompt, area = true) { text ->
            model.change(typed = true) { it.copy(prompt = text) }
        }
    }
    if (!model.creating) {
        notice("source", if (now.legacy) adminText("triggers.emailReceived.legacy")
            else adminText("triggers.emailReceived.sourceLocked"))
    } else {
        model.inbox?.items(this, model.mailRouting, model.work) { model.mailboxes.reload(session) }
    }
}

private fun AutoLines.mailboxFields(model: AutoTriggerModel, choice: AutoValue?) {
    val label = adminText("triggers.emailReceived.mailbox")
    if (model.creating) {
        val rows = model.mailboxes.value(model.mailboxesPath)?.get("accounts")?.items.orEmpty()
            .filter { !model.assistant || it["personal"].yes }
        select("mailbox", label, choice?.let { AutoEmailForm.routeId(it) }.orEmpty(),
            rows.map { AutoEmailForm.routeId(it) to it["label"].text },
            adminText("triggers.emailReceived.chooseMailbox")) { id ->
            val account = rows.firstOrNull { AutoEmailForm.routeId(it) == id }?.get("account") ?: AutoValue.NULL
            model.email { it.copy(account = account, sender = AutoValue.NULL) }
        }
    } else {
        row("mailbox", label,
            choice?.get("label")?.text ?: adminText("triggers.emailReceived.sourceUnavailable"))
    }
    if (model.mailboxes.failure != null) {
        notice("email-error", adminText("triggers.emailReceived.sourceError"), NessieTone.Danger)
        button("retry-account", adminText("triggers.emailReceived.retry")) {
            autoLaunch { model.mailboxes.reload(session) }
        }
    } else if (model.mailboxesPath != null && model.mailboxes.pending) {
        loading("email-loading")
    }
}

private fun AutoLines.answerFields(model: AutoTriggerModel, now: AutoEmailForm, choice: AutoValue?) {
    val action = adminText("triggers.emailReceived.action")
    val behaviors = behaviors(model, choice)
    if (model.creating) {
        select("reply", action, now.behavior, behaviors) { next -> model.email { it.copy(behavior = next) } }
    } else {
        row("reply", action, behaviors.firstOrNull { it.first == now.behavior }?.second)
    }
    if (!model.assistant || now.behavior == "review" && (model.creating || now.sender.isNull)) return
    val answer = model.mailboxes.value(model.mailboxesPath)
    val sender = now.correspondent(answer)?.let { AutoEmailForm.address(it["label"].text) }
    val title = adminText("triggers.emailReceived.correspondent")
    if (model.creating) {
        val rows = answer?.get("correspondents")?.items.orEmpty()
        val chosen = if (now.sender.isNull) "" else AutoEmailForm.routeId(autoObject("account" to now.sender))
        select("sender", title, chosen,
            rows.map { AutoEmailForm.routeId(it) to AutoEmailForm.address(it["label"].text) },
            adminText("triggers.emailReceived.chooseAddress")) { id ->
            val account = rows.firstOrNull { AutoEmailForm.routeId(it) == id }?.get("account") ?: AutoValue.NULL
            model.email { it.copy(sender = account) }
        }
    } else {
        row("sender", title, sender ?: adminText("triggers.emailReceived.sourceUnavailable"))
    }
    val from = AutoEmailForm.address((choice ?: return)["label"].text)
    notice("sender-info", adminText("triggers.emailReceived.correspondentHelp", "address" to from))
    if (now.behavior != "automatic") return
    if (sender != null) {
        notice("scope", adminText("emailTriggerReplies.scope",
            "agent" to model.agentName, "sender" to sender, "account" to from))
    }
    if (model.creating) {
        select("duration", adminText("emailTriggerReplies.duration"), now.duration,
            AutoEmailReplies.DURATIONS.map { it to AutoEmailReplies.word(this, it) }) { next ->
            model.email { it.copy(duration = next) }
        }
    }
}
