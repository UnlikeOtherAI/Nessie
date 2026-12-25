package works.nessie.chat

import works.nessie.ui.NessieTone

// The fields of a trigger another service calls (`TriggerWebhook.tsx`, `TriggerSentry.tsx`).

private fun AutoTriggerModel.webhook(typed: Boolean = false, edit: (AutoWebhookForm) -> AutoWebhookForm) =
    change(typed) { it.copy(webhook = edit(it.webhook)) }

private fun AutoTriggerModel.sentry(typed: Boolean = false, edit: (AutoValue) -> AutoValue) =
    webhook(typed) { it.copy(sentry = edit(it.sentry)) }

/** The address another service calls: a trigger's own, or the one every bearer key shares. */
internal fun AdminSession.autoWebhookAddress(trigger: String?): String =
    page.route.origin.trimEnd('/') + "/api/triggers/" + (trigger?.let { segment(it) + "/" }.orEmpty()) + "webhook"

private fun AutoLines.signature(
    model: AutoTriggerModel, id: String, label: String, detail: String,
) = secret(id, label, model.secret, detail, model.secretError) { model.secret = it.take(2048) }

internal fun AutoLines.webhookFields(model: AutoTriggerModel) {
    val form = model.form
    if (model.convertsWebhook(form) && model.signed) {
        signature(model, "replacement", adminText("triggers.visibility.webhookSigningSecret"),
            adminText("triggers.visibility.webhookSigningSecretHelp"))
        button("replace", adminText("common.save"), disabled = model.saver.state == AutoSaver.State.Saving) {
            model.replaceSignature()
        }
    }
    model.reconnect?.let { how ->
        notice("reconnect", if (how == "signed") adminText("triggers.visibility.webhookSignedReconnect")
            else adminText("triggers.visibility.webhookReconnect"))
    }
    if (model.creating && !form.workflow) {
        select("source", adminText("triggers.sentry.source"), form.webhook.source, listOf(
            "repository" to adminText("triggers.repository.name"), "untrusted" to adminText("triggers.intake.name"),
            "generic" to adminText("triggers.sentry.generic"), "sentry" to adminText("triggers.sentry.name"),
        )) { next ->
            model.formError = null
            model.secret = ""
            model.webhook { it.copy(source = next) }
        }
    }
    when (form.webhook.source) {
        "sentry" -> sentryFields(model)
        "repository" -> notice("connect", adminText("triggers.repository.connect"))
        "untrusted" -> {
            intakeFields(model)
            endpointLines(model)
        }
        else -> endpointLines(model)
    }
}

private fun AutoLines.endpointLines(model: AutoTriggerModel) {
    val saved = model.trigger
    if (model.signed && saved != null) {
        return code("url", adminText("triggers.facts.endpoint"), session.autoWebhookAddress(saved.id))
    }
    notice("intro", adminText("triggers.fields.webhookIntro"))
    code("url", adminText("triggers.fields.sharedEndpoint"), session.autoWebhookAddress(null))
    row("header", adminText("triggers.fields.authHeader"), "Authorization: Bearer <api-key>")
    row("alt", adminText("triggers.fields.alternateHeader"), "X-Nessie-Trigger-Key: <api-key>")
    notice("info", adminText("triggers.fields.webhookSummary"))
}

// MARK: Requests from outside

private fun AutoLines.intakeFields(model: AutoTriggerModel) {
    val now = model.form.webhook
    fun line(id: String, label: String, value: String, limit: Int, set: AutoWebhookForm.(String) -> AutoWebhookForm) =
        field(id, label, value, required = true, disabled = !model.creating, limit = limit, verbatim = true) { text ->
            model.webhook(typed = true) { it.set(text) }
        }
    notice("scope", adminText("triggers.intake.scope"))
    line("categories", adminText("triggers.intake.categories"), now.categories, 400) { copy(categories = it) }
    val flip = { model.webhook { it.copy(crm = !it.crm) } }
    toggle("crm", adminText("triggers.intake.create"), now.crm, run = if (model.creating) flip else null)
    if (!now.crm) return
    notice("automation", adminText("triggers.intake.automation"))
    line("objectType", adminText("triggers.intake.objectType"), now.objectType, 63) { copy(objectType = it) }
    line("titleField", adminText("triggers.intake.titleField"), now.titleField, 63) { copy(titleField = it) }
    line("categoryField", adminText("triggers.intake.categoryField"), now.categoryField, 63) {
        copy(categoryField = it)
    }
}

// MARK: Sentry

private fun AutoTriggerModel.setRoute(index: Int, key: String, value: String, typed: Boolean = false) =
    sentry(typed) { settings ->
        settings.setting("routes", settings["routes"].items.mapIndexed { at, route ->
            if (at == index) route.setting(key, value) else route
        })
    }

private fun AutoLines.sentryFields(model: AutoTriggerModel) {
    val now = model.form.webhook.sentry
    val mode = now["mode"].text
    select("mode", adminText("triggers.sentry.mode"), mode, listOf(
        "new_issues" to adminText("triggers.sentry.newIssues"),
        "every_event" to adminText("triggers.sentry.everyEvent"),
    )) { next -> model.sentry { it.setting("mode", next) } }
    notice("cost", adminText("triggers.sentry.costHint"))
    if (mode == "every_event") notice("business", adminText("triggers.sentry.businessHint"))
    field("slug", adminText("triggers.sentry.organisation"), now["organizationSlug"].text, verbatim = true) { text ->
        model.sentry(typed = true) { it.setting("organizationSlug", text) }
    }
    select("project", adminText("triggers.sentry.project"), now["projectId"].text,
        autoChoices(model.registry.projects, adminText("triggers.sentry.chooseProject"))) { id ->
        model.sentry { autoSentryPlaced(it, "projectId" to id, "boardId" to "") }
    }
    select("board", adminText("triggers.sentry.board"), now["boardId"].text,
        autoChoices(model.boardRows.filter { it["managedSourceId"].text.isEmpty() },
            adminText("triggers.sentry.chooseBoard"))) { id ->
        model.sentry { autoSentryPlaced(it, "boardId" to id) }
    }
    select("bug", adminText("triggers.sentry.type"), now["bugTypeId"].text,
        autoChoices(model.typeRows.filter { it["role"].text == "standard" },
            adminText("triggers.sentry.chooseType"))) { id -> model.sentry { it.setting("bugTypeId", id) } }
    routeFields(model, now["routes"].items)
    signatureFields(model)
}

private fun AutoLines.routeFields(model: AutoTriggerModel, routes: List<AutoValue>) {
    val grouped = model.typeRows.any { it["role"].text == "epic" }
    heading("routes", adminText("triggers.sentry.routes"))
    routes.forEachIndexed { index, route ->
        val id = "route-$index"
        field(id, adminText("triggers.sentry.projectSlug"), route["projectSlug"].text, verbatim = true) { text ->
            model.setRoute(index, "projectSlug", text, typed = true)
        }
        if (grouped) {
            row("$id-epic", adminText("projects.taskDialog.epic"),
                Auto.filled(route["epicId"].text) ?: adminText("projects.taskDialog.epicNone")) {
                model.epicText = ""
                model.epicRoute = index
            }
        }
        button("$id-remove", adminText("triggers.sentry.removeRoute"), disabled = routes.size == 1) {
            model.sentry { it.setting("routes", routes.filterIndexed { at, _ -> at != index }) }
        }
    }
    button("add-route", adminText("triggers.sentry.addRoute")) {
        model.sentry { it.setting("routes", routes + AutoWebhookForm.ROUTE) }
    }
}

private fun AutoLines.signatureFields(model: AutoTriggerModel) {
    val saved = model.trigger
    signature(model, "signature", adminText("triggers.sentry.secret"),
        if (model.creating) adminText("triggers.sentry.secretNeeded") else adminText("triggers.sentry.secretSaved"))
    if (saved != null) {
        button("save-secret", adminText("triggers.sentry.saveSecret"), disabled = model.work.busy) {
            model.saveSentrySecret()
        }
        model.work.error?.let { notice("result-error", it, NessieTone.Danger) }
        model.secretResult?.let { notice("result", it, NessieTone.Success) }
        code("endpoint", adminText("triggers.sentry.endpoint"), session.autoWebhookAddress(saved.id))
    } else {
        row("endpoint", adminText("triggers.sentry.endpoint"), adminText("triggers.sentry.endpointAfterSave"))
    }
    notice("setup", adminText("triggers.sentry.setup"))
}

/** The epic a Sentry project's bugs are filed under, found by its title. */
internal fun AutoLines.epicPicker(model: AutoTriggerModel, index: Int, current: String) {
    fun name(task: AutoValue) = Auto.filled(task["title"].text) ?: Auto.filled(task["purpose"].text)
        ?: adminText("projects.task.untitled")
    fun choose(id: String) {
        model.setRoute(index, "epicId", id)
        model.epicRoute = null
    }
    field("search", adminText("projects.taskDialog.epic"), model.epicText) { model.epicText = it }
    model.epic.value(model.epicPath)?.takeIf { it.id == current }?.let { row("current", name(it)) }
    if (!pending(model.epics, prefix = "epics-")) {
        val rows = model.epics.data?.items.orEmpty()
        if (rows.isEmpty()) empty("none", adminText("projects.taskDialog.epicNoneFound"))
        for (found in rows) {
            val closed = found["archivedAt"].text.isNotEmpty() || found["status"].text in listOf("failed", "cancelled")
            val pick = { choose(found.id) }
            row("epic-" + found.id, name(found), run = if (closed) null else pick)
        }
    }
    button("clear", adminText("projects.taskDialog.epicNone")) { choose("") }
    button("close", adminText("common.close")) { model.epicRoute = null }
}
