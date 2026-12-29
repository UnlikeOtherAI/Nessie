package works.nessie.chat

/** Sentry's settings on another project or board, whose types and epics are its own. */
internal fun autoSentryPlaced(settings: AutoValue, vararg values: Pair<String, String>): AutoValue {
    var next = settings
    for ((name, value) in values) next = next.setting(name, value)
    val routes = settings["routes"].items.map { it.setting("epicId", "") }
    return next.setting("bugTypeId", "").setting("routes", routes)
}

/** Another board: its own columns and types, with its work starting where work usually does. */
internal fun AutoTriggerModel.onBoard(form: AutoTriggerForm, board: AutoValue): AutoTriggerForm {
    val none = privateTicket || form.ticket.admission == "manual"
    val start = if (none) emptyList() else {
        board["columns"].items.filter { it["category"].text == "in_progress" }.map { it.id }
    }
    return form.copy(ticket = form.ticket.copy(
        boardId = board.id, research = AutoValue.NULL, types = emptyList(), endColumns = emptyList(), pickup = start))
}

/** Why fewer people read a space than the trigger's channel, or null when everybody there does. */
internal fun autoNarrower(session: AdminSession, space: AutoValue): String? {
    if (space["sensitivityTier"].text == "restricted") {
        return session.adminText("triggers.document.spaceRestriction.restricted")
    }
    if (space["ownerAgentId"].text.isNotEmpty() || space["privateToAgentId"].text.isNotEmpty()) {
        return session.adminText("triggers.document.spaceRestriction.agentOwned")
    }
    val shown = space["visibility"].text
    if (shown == "project" || shown == "organization") return null
    val name = if (shown == "private") "owner" else shown
    val audience = AutoLines(session).word(Auto.adminKey("triggers.document.visibility." + name), shown)
    return session.adminText("triggers.document.spaceRestriction.visibility", "audience" to audience)
}

/**
 * Keeps a form on choices that exist. The model answers what is offered from the form it holds, so each correction is
 * put back into it before the next one asks.
 */
internal class AutoTriggerSettle(private val model: AutoTriggerModel) {
    private val registry = model.registry

    fun settled(start: AutoTriggerForm, put: (AutoTriggerForm) -> Unit): AutoTriggerForm {
        var form = whom(start)
        put(form)
        if (model.creating && !form.workflow && model.channels.none { it.id == form.channelId }) {
            form = form.copy(channelId = model.channels.firstOrNull()?.id.orEmpty())
            put(form)
        }
        return when (form.type) {
            "ticket_changed" -> ticket(form)
            "webhook" -> sentry(form)
            "document_changed" -> document(form)
            else -> form
        }
    }

    private fun whom(form: AutoTriggerForm): AutoTriggerForm {
        var next = form
        if (model.creating && model.pinned == null) {
            if (registry.installations.isEmpty()) next = next.copy(workflow = false)
            else if (registry.agents.isEmpty()) next = next.copy(workflow = true)
        }
        if (next.workflow && next.type in AutoTriggerForm.AGENT_ONLY) next = next.copy(type = "manual")
        if (!model.creating) return next
        if (next.workflow) {
            val free = model.pinned?.installationId.isNullOrEmpty()
            if (free && registry.installations.none { it.id == next.installationId }) {
                next = next.copy(installationId = registry.installations.firstOrNull()?.id.orEmpty())
            }
        } else {
            val offered = if (next.type !in AutoTriggerForm.AGENT_ONLY) registry.agents else {
                registry.agents.filter { it["agentKind"].text != "personal_assistant" }
            }
            if (model.pinned?.agentId.isNullOrEmpty() && offered.none { it.id == next.agentId }) {
                val first = offered.firstOrNull { it["channelIds"].items.isNotEmpty() } ?: offered.firstOrNull()
                next = next.copy(agentId = first?.id.orEmpty())
            }
        }
        return next
    }

    private fun ticket(form: AutoTriggerForm): AutoTriggerForm {
        val boards = model.boardRows
        val usual = boards.firstOrNull { it["isDefault"].yes } ?: boards.firstOrNull()
        val placed = if (usual == null || boards.any { it.id == form.ticket.boardId }) form else {
            model.onBoard(form, usual)
        }
        if (!model.privateTicket) return placed
        return placed.copy(ticket = placed.ticket.copy(admission = "", onAssignment = true, pickup = emptyList()))
    }

    private fun sentry(form: AutoTriggerForm): AutoTriggerForm {
        val webhook = form.webhook
        if (webhook.source != "sentry") return form
        val sentry = webhook.sentry
        val boards = model.boardRows
        if (boards.isNotEmpty() && boards.none { it.id == sentry["boardId"].text }) {
            val board = boards.firstOrNull { it["isDefault"].yes && it["managedSourceId"].text.isEmpty() }
            if (board != null) {
                return form.copy(webhook = webhook.copy(sentry = autoSentryPlaced(sentry, "boardId" to board.id)))
            }
        }
        if (sentry["bugTypeId"].text.isNotEmpty()) return form
        val bug = model.typeRows.firstOrNull {
            it["systemNameKey"].text == "bug" && it["role"].text == "standard"
        } ?: return form
        return form.copy(webhook = webhook.copy(sentry = sentry.setting("bugTypeId", bug.id)))
    }

    private fun document(form: AutoTriggerForm): AutoTriggerForm {
        val listed = model.spaces.value(model.spacesPath)?.items ?: return form
        val current = form.document.spaceId
        if (current.isNotEmpty()) {
            if (listed.any { it.id == current }) return form
            val known = model.space.value(model.spacePath)
            if (known == null || known.id != current ||
                known["projectId"].text == model.channel?.get("projectId")?.text) return form
        }
        val next = (listed.firstOrNull { it["metadata"]["projectDocuments"].yes }
            ?: listed.firstOrNull { autoNarrower(model.session, it) == null } ?: listed.firstOrNull())?.id
        if (next == null || next == current) return form
        return form.copy(document = form.document.copy(spaceId = next, folderId = "", pages = emptyList()))
    }
}
