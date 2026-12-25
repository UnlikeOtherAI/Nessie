package works.nessie.chat

import works.nessie.ui.NessieTone

// The fields of a trigger that works a board's tickets (`TriggerTicket.tsx`).

private fun AutoTriggerModel.ticket(typed: Boolean = false, edit: (AutoTicketForm) -> AutoTicketForm) =
    change(typed) { it.copy(ticket = edit(it.ticket)) }

private fun AutoTriggerModel.columns(): List<AutoValue> =
    boardRows.firstOrNull { it.id == form.ticket.boardId }?.get("columns")?.items.orEmpty()

internal fun AutoLines.ticketFields(model: AutoTriggerModel) {
    val ticket = model.form.ticket
    val anyStart = ticket.admission.isEmpty()
    if (model.privateTicket) {
        select("project", adminText("triggers.ticket.workProject"), ticket.projectId,
            autoChoices(model.registry.projects, adminText("triggers.ticket.chooseWorkProject"))) { id ->
            model.ticket {
                it.copy(projectId = id, boardId = "", research = AutoValue.NULL, types = emptyList(),
                    endColumns = emptyList(), pickup = emptyList())
            }
        }
        notice("private", adminText("triggers.ticket.privateAssignmentHint"))
    }
    if (model.boards.failure != null && model.boardRows.isEmpty()) pending(model.boards, prefix = "boards-")
    select("board", adminText("triggers.ticket.board"), ticket.boardId,
        model.boardRows.map { it.id to session.page.projBoardName(it.json) },
        adminText("triggers.ticket.noBoard")) { id ->
        model.boardRows.firstOrNull { it.id == id }?.let { board -> model.change { model.onBoard(it, board) } }
    }
    refused(model, "boardId")
    if (!model.privateTicket && model.research == null) admission(model)
    refused(model, "admission")
    ticketTypes(model, anyStart)
    if (anyStart) {
        val flip = { model.ticket { it.copy(onAssignment = !it.onAssignment) } }
        toggle("assigned", adminText("triggers.ticket.onAssignment"), ticket.onAssignment,
            run = if (model.privateTicket) null else flip)
    }
    refused(model, "onAssignment")
    if (!model.privateTicket && ticket.admission != "manual") starts(model, anyStart)
    if (anyStart && !model.privateTicket) research(model)
    wakes(model)
    ends(model)
    field("instructions", adminText("triggers.ticket.instructions.title"), ticket.instructions, area = true,
        detail = adminText("triggers.ticket.instructions.hint"), error = model.errors["instructions"]) { text ->
        model.ticket(typed = true) { it.copy(instructions = text) }
    }
}

private fun AutoLines.admission(model: AutoTriggerModel) = select(
    "admission", adminText("triggers.ticket.facts.startsWork"), model.form.ticket.admission, listOf(
        "" to adminText("triggers.ticket.either"), "manual" to adminText("triggers.ticket.manual"),
        "assignment_and_column" to adminText("triggers.ticket.both"))) { next ->
    val epics = model.typeRows.filter { it["role"].text == "epic" }.map { it.id }
    model.ticket {
        it.copy(admission = next, types = if (next.isEmpty()) it.types else it.types - epics.toSet(),
            assignOnPickup = false, onAssignment = next != "manual",
            pickup = if (next == "manual") emptyList() else it.pickup)
    }
}

private fun AutoLines.ticketTypes(model: AutoTriggerModel, anyStart: Boolean) {
    if (model.typeRows.isNotEmpty()) {
        heading("types", adminText("triggers.ticket.typesTitle"),
            if (anyStart) adminText("triggers.ticket.typesHint") else adminText("triggers.ticket.noEpics"))
    }
    for (type in model.typeRows) {
        if (!anyStart && type["role"].text == "epic") continue
        val on = type.id in model.form.ticket.types
        toggle("type-" + type.id, type["name"].text, on) {
            model.ticket { it.copy(types = Auto.toggled(it.types, type.id, !on)) }
        }
    }
    refused(model, "typeIds")
}

private fun AutoLines.starts(model: AutoTriggerModel, anyStart: Boolean) {
    val now = model.form.ticket
    heading("start", adminText("triggers.ticket.startWorkTitle"),
        if (anyStart) adminText("triggers.ticket.startWorkHint") else adminText("triggers.ticket.bothHint"))
    for (column in model.columns()) {
        val on = column.id in now.pickup
        val ends = now.ends(column)
        val category = column["category"].text
        val flip = { model.ticket { it.copy(pickup = Auto.toggled(it.pickup, column.id, !on)) } }
        toggle("start-" + column.id, session.page.projColumnName(column.json), on,
            if (ends) adminText("triggers.ticket.endsWorkCannotStart")
            else word(Auto.adminKey("triggers.ticket.categories." + category), category),
            if (ends && !on) null else flip)
    }
    if (anyStart && !now.onAssignment && now.pickup.isEmpty()) {
        notice("no-start", adminText("triggers.ticket.noStartColumn"))
    }
    if (anyStart) {
        toggle("pickup", adminText("triggers.ticket.assignSwitch"), now.assignOnPickup,
            adminText("triggers.ticket.assignDescription")) {
            model.ticket { it.copy(assignOnPickup = !it.assignOnPickup) }
        }
    }
    refused(model, "pickup")
}

private val PROVIDERS = mapOf("jira" to "Jira", "linear" to "Linear", "trello" to "Trello", "github" to "GitHub")

private fun AutoLines.wakes(model: AutoTriggerModel) {
    heading("wake", adminText("triggers.ticket.wakeTitle"), adminText("triggers.ticket.wakeHint"))
    for (kind in AutoTicketForm.KINDS) {
        val on = kind in model.form.ticket.kinds
        toggle("wake-$kind", word(Auto.adminKey("triggers.ticket.followKinds." + kind), kind), on) {
            model.ticket { it.copy(kinds = Auto.toggled(it.kinds, kind, !on)) }
        }
    }
    toggle("source-events", adminText("triggers.ticket.sourceEvents"), model.form.ticket.sourceEvents,
        adminText("triggers.ticket.sourceEventsDescription")) {
        model.ticket { it.copy(sourceEvents = !it.sourceEvents) }
    }
    val mirrored = model.sources.rows(model.sourcesPath).map { PROVIDERS[it["provider"].text] ?: it["provider"].text }
    if (mirrored.isNotEmpty()) {
        notice("mirrors", adminText("triggers.ticket.mirroredBoards", "providers" to mirrored.joinToString(", ")))
    }
}

private fun AutoLines.ends(model: AutoTriggerModel) {
    val now = model.form.ticket
    heading("end", adminText("triggers.ticket.endWorkTitle"), adminText("triggers.ticket.endWorkHint"))
    toggle("todo", adminText("triggers.ticket.anyTodoColumn"), now.endOnTodo) {
        model.ticket { it.copy(endOnTodo = !it.endOnTodo) }
    }
    toggle("done", adminText("triggers.ticket.anyDoneColumn"), now.endOnDone) {
        model.ticket { it.copy(endOnDone = !it.endOnDone) }
    }
    for (column in model.columns()) {
        if (column["category"].text != "in_progress" && column["category"].text != "review") continue
        val on = column.id in now.endColumns
        val flip = { model.ticket { it.copy(endColumns = Auto.toggled(it.endColumns, column.id, !on)) } }
        toggle("end-" + column.id, session.page.projColumnName(column.json), on,
            run = if (column.id in now.pickup) null else flip)
    }
    refused(model, "boardResearch")
    refused(model, "follow")
    refused(model, "endOn")
}

// MARK: Research kept with the board

private fun AutoTriggerModel.setResearch(vararg values: Pair<String, Any?>) {
    var next = research ?: return
    for ((name, value) in values) next = next.setting(name, value)
    ticket { it.copy(research = next) }
}

private fun AutoLines.research(model: AutoTriggerModel) {
    val research = model.research
    val review = model.columns().filter { it["category"].text == "review" }
    toggle("research", adminText("triggers.ticket.research.enable"), research != null,
        adminText("triggers.ticket.research.hint")) {
        val next = if (research != null) AutoValue.NULL else autoObject(
            "coordinatorAgentId" to "", "readyTriggerId" to "", "readyColumnId" to review.firstOrNull()?.id.orEmpty(),
            "crmRegistryEntryIds" to emptyList<String>(), "crmReadRegistryEntryIds" to emptyList<String>(),
            "localOnly" to true, "dossierIndexing" to "none")
        model.ticket { it.copy(research = next) }
    }
    if (research == null) return
    val coordinators = model.registry.agents.filter {
        it.id != model.form.agentId && it["visibility"].text == "team" && !it["systemManaged"].yes &&
            it["ownerUserId"].text.isNotEmpty()
    }
    val coordinator = research["coordinatorAgentId"].text
    val column = research["readyColumnId"].text
    notice("authority", adminText("triggers.ticket.research.authority"))
    select("coordinator", adminText("triggers.ticket.research.coordinator"), coordinator,
        autoChoices(coordinators, adminText("triggers.ticket.research.chooseAgent"))) { id ->
        model.setResearch("coordinatorAgentId" to id, "readyTriggerId" to "")
    }
    select("column", adminText("triggers.ticket.research.reviewColumn"), column,
        autoChoices(review, adminText("triggers.ticket.research.chooseColumn"))) { id ->
        model.setResearch("readyColumnId" to id, "readyTriggerId" to "")
    }
    val rules = model.rules.rows(model.rulesPath).filter { rule ->
        rule["type"].text == "ticket_changed" && rule["agentId"].text == coordinator &&
            rule["config"]["boardId"].text == model.form.ticket.boardId &&
            column in rule["config"]["pickup"]["columnIds"].strings
    }
    select("rule", adminText("triggers.ticket.research.reviewRule"), research["readyTriggerId"].text,
        autoChoices(rules, adminText("triggers.ticket.research.chooseRule"),
            adminText("triggers.ticket.research.unnamedRule"))) { id ->
        model.setResearch("readyTriggerId" to id)
    }
    notice("tools", adminText("triggers.ticket.research.toolsHint"))
    customerTools(model, research)
    if (model.tools.failure != null || model.rules.failure != null) {
        notice("research-error", adminText("triggers.ticket.research.loadFailed"), NessieTone.Danger)
    }
    notice("indexing", adminText("triggers.ticket.research.indexing"))
    notice("local", adminText("triggers.ticket.research.local"))
}

private fun AutoLines.customerTools(model: AutoTriggerModel, research: AutoValue) {
    val chosen = research["crmRegistryEntryIds"].strings
    val reads = research["crmReadRegistryEntryIds"].strings
    val teams = model.tools.value(model.toolsPath)?.get("teams")?.items.orEmpty()
        .filter { it["teamId"].text == session.viewer.teamId }
    for (tool in teams.flatMap { it["groups"].items }.flatMap { it["tools"].items }) {
        val id = tool["registryEntryId"].text
        val on = id in chosen
        val reading = id in reads
        val usable = tool["enabled"].yes && !tool["stale"].yes
        val use = {
            model.setResearch("crmRegistryEntryIds" to Auto.toggled(chosen, id, !on),
                "crmReadRegistryEntryIds" to if (on) reads - id else reads)
        }
        toggle("tool-$id", tool["description"].text.ifEmpty { tool["name"].text }, on, run = if (usable) use else null)
        if (!on) continue
        val read = { model.setResearch("crmReadRegistryEntryIds" to Auto.toggled(reads, id, !reading)) }
        toggle("read-$id", adminText("triggers.ticket.research.readbackTool"), reading,
            run = if (usable && tool["readOnly"].yes) read else null)
    }
}
