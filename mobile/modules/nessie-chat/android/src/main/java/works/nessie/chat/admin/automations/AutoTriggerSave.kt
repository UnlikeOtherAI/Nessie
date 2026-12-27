package works.nessie.chat

import kotlinx.coroutines.CancellationException

// How a trigger is written: every change of a saved one, and a new one once (`trigger-save-refusal.ts`,
// `useEmailTriggerSave.ts`).

private const val WORKFLOWS = "/api/v1/workflows/"

/** Only one save runs at a time, and each carries the whole trigger as it stood. */
internal suspend fun AutoTriggerModel.save(through: AdminSession, form: AutoTriggerForm, secret: String) {
    val trigger = trigger ?: return
    trying()
    val converting = convertsWebhook(form)
    val signing = converting && signed
    if (signing && secret.isEmpty()) return
    var body = try {
        val event = if (catalogueOffered && !isEmail) form.event else AutoTriggerForm.OPEN_EVENT
        val changes = form.visibility != null && form.visibility != trigger["visibility"].text
        form.withCurrentFirstRun(trigger, acceptedFirstRunEdit).payload(session, trigger, event, changes, "")
    } catch (refusal: AutoFormRefusal) {
        return show(refusal)
    }
    if (body["description"].isNull) body = body.setting("description", AutoValue.NULL)
    if (form.enabled == trigger["enabled"].yes) body = body.setting("enabled", null)
    if (visibilityIsChosen && form.visibility != null && form.visibility != trigger["visibility"].text) {
        body = body.setting("visibility", form.visibility)
    }
    if (signing) body = body.setting("webhookSigningSecret", secret)
    if (!form.workflow && form.channelId.isNotEmpty() && form.channelId != trigger["targetChannelId"].text &&
        !ownsChannel) {
        body = body.setting("targetChannelId", form.channelId)
    }
    try {
        val saved = through.autoSend("PUT", WORKFLOWS + "triggers/" + segment(trigger.id), body)
        val own = converting && saved["visibility"].text == "private"
        if (own) this.secret = ""
        val same = saved.takeIf { it.id == trigger.id }
        if (same != null) finished(same)
        settled(same, form.firstRunEdit, if (!own) null else if (signing) "signed" else "bearer")
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (error: Exception) {
        if (signing && refusals(error).any { it["path"].text == "webhookSigningSecret" }) {
            secretError = session.adminText("triggers.visibility.webhookSigningSecretReused")
            return
        }
        showRefusal(error)
        throw error
    }
}

/** A signature the person typed for a team webhook that becomes theirs. */
internal fun AutoTriggerModel.replaceSignature() {
    val typed = secret.trim()
    secretError = if (typed.length in 16..2048) null else session.adminText("triggers.sentry.secretRequired")
    if (secretError != null) return
    val sent = form
    saver.save { through -> save(through, sent, typed) }
}

internal fun AutoTriggerModel.saveSentrySecret() {
    val trigger = trigger ?: return
    val typed = secret.trim()
    secretError = if (typed.length >= 16) null else session.adminText("triggers.sentry.secretRequired")
    if (secretError != null) return
    secretResult = null
    work.run("secret", session, session.adminText("triggers.sentry.secretFailed")) {
        session.autoSend("PUT", WORKFLOWS + "triggers/" + segment(trigger.id),
            autoObject("webhookSigningSecret" to typed))
        secret = ""
        secretResult = session.adminText("triggers.sentry.secretUpdated")
    }
}

// MARK: Creating

internal fun AutoTriggerModel.create() {
    errors = emptyMap()
    formError = null
    joinId = ""
    secretError = null
    work.run("create", session) {
        if (isEmail) return@run createEmail()
        val body = try {
            val event = if (catalogueOffered) form.event else AutoTriggerForm.OPEN_EVENT
            var made = form.payload(session, null, event, false, secret.trim()).setting("type", form.type)
            if (visibilityIsChosen) made = made.setting("visibility", visibility)
            placed(made)
        } catch (refusal: AutoFormRefusal) {
            return@run show(refusal)
        }
        val holder = if (form.workflow) "workflow-installations/" + segment(form.installationId)
            else "agents/" + segment(form.agentId)
        try {
            val made = session.autoSend("POST", "$WORKFLOWS$holder/triggers", body)
            secret = ""
            finished(made)
        } catch (stopped: CancellationException) {
            throw stopped
        } catch (error: Exception) {
            showRefusal(error)
        }
    }
}

private fun AutoTriggerModel.placed(body: AutoValue): AutoValue {
    if (form.workflow) {
        if (form.installationId.isEmpty()) {
            throw AutoFormRefusal(session.adminText("triggers.errors.chooseWorkflow"))
        }
        return body.setting("visibility", null)
    }
    if (form.agentId.isEmpty()) throw AutoFormRefusal(session.adminText("triggers.errors.chooseAgent"))
    if (ownsChannel) return body
    if (form.channelId.isEmpty()) throw AutoFormRefusal(session.adminText("triggers.errors.chooseChannel"))
    val roomed = body.setting("targetChannelId", form.channelId)
    return if (reportsAlone) roomed.setting("conversation", "own") else roomed
}

private suspend fun AutoTriggerModel.createEmail() {
    val email = form.email ?: return
    val answers = assistant && email.behavior != "review"
    formError = when {
        email.account.id.isEmpty() -> session.adminText("triggers.emailReceived.chooseMailbox")
        mailboxBlocked -> session.adminText("triggers.emailReceived.readAccessRequired")
        !clientsEmail && form.name.isBlank() -> session.adminText("triggers.errors.nameRequired")
        answers && email.sender.id.isEmpty() -> session.adminText("triggers.emailReceived.chooseCorrespondent")
        else -> null
    }
    if (formError != null) return
    val room = if (assistant) Auto.filled(target?.channelId) ?: form.channelId else form.channelId
    var body = autoObject(
        "account" to email.account,
        "name" to form.name.trim().ifEmpty { session.adminText("triggers.emailReceived.label") },
        "instructions" to if (clientsEmail) "" else form.prompt, "replyBehavior" to email.behavior)
    if (answers) body = body.setting("senderAccount", email.sender)
    if (!clientsEmail && room.isNotEmpty()) body = body.setting("targetChannelId", room)
    if (reportsAlone) body = body.setting("conversation", "own")
    val saved = try {
        session.autoSend("POST", WORKFLOWS + "agents/" + segment(form.agentId) + "/email-trigger", body)
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (error: Exception) {
        val code = error.autoCode
        if (code == "EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED") joinId = room
        // The choices were stale: read again so the mailbox's line can offer to hand it over.
        if (code == "EMAIL_TRIGGER_INBOX_OVERRIDE" || code == "EMAIL_TRIGGER_READER_CONFLICT") {
            mailboxes.reload(session)
        }
        formError = emailWords(code) ?: session.autoError(error, session.adminText("triggers.errors.saveFailed"))
        return
    }
    if (saved["kind"].text == "clients") {
        close()
        return session.open(saved["source"]["settingsUrl"].text)
    }
    val made = saved["trigger"]
    if (answers && email.behavior == "automatic") {
        try {
            AutoEmailReplies.allow(session, made.id, email.sender, email.duration)
        } catch (stopped: CancellationException) {
            throw stopped
        } catch (error: Exception) {
            formError = when {
                error is AutoFormRefusal -> error.message
                error.autoCode == "EMAIL_REPLY_PERMISSION_EXISTS" ->
                    session.adminText("emailTriggerReplies.conflict")
                else -> session.autoError(error, session.adminText("emailTriggerReplies.failed"))
            }
            return
        }
    }
    finished(made)
}

private fun AutoTriggerModel.emailWords(code: String): String? = when (code) {
    "EMAIL_TRIGGER_INBOX_OVERRIDE", "EMAIL_TRIGGER_READER_CONFLICT" ->
        session.adminText("triggers.emailReceived.routingConflict")
    "EMAIL_TRIGGER_DESTINATION_UNAVAILABLE" ->
        session.adminText("triggers.emailReceived.destinationUnavailable")
    "EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED" ->
        session.adminText("triggers.emailReceived.destinationJoinRequired")
    "EMAIL_TRIGGER_DESTINATION_CONFLICT" -> session.adminText("triggers.emailReceived.destinationConflict")
    "EMAIL_TRIGGER_CORRESPONDENT_REQUIRED" -> session.adminText("triggers.emailReceived.chooseCorrespondent")
    "EMAIL_TRIGGER_AUTOMATIC_UNAVAILABLE" -> session.adminText("triggers.emailReceived.automaticUnavailable")
    "EMAIL_TRIGGER_UNAVAILABLE" -> session.adminText("triggers.emailReceived.sourceUnavailable")
    "EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE" -> session.adminText("triggers.emailReceived.sourceError")
    "EMAIL_TRIGGER_READER_ACCESS_REQUIRED" -> session.adminText("triggers.emailReceived.readAccessRequired")
    else -> null
}

// MARK: What the server refused

private fun refusals(error: Throwable): List<AutoValue> =
    if (error.autoCode == "TRIGGER_CONFIG_REFUSED") error.autoDetails["refusals"].items else emptyList()

private val AutoTriggerModel.refusalFields: List<String> get() {
    val named = event
    return when {
        form.type == "document_changed" -> listOf("targetChannelId", "spaceId", "folderPageId", "pageIds", "labels",
            "kinds", "fireOn", "quietSeconds", "includeAgentEdits", "instructions")
        named != null -> listOf("event", "targetChannelId") + named.fields
        else -> listOf("boardId", "admission", "typeIds", "onAssignment", "pickup", "follow", "endOn",
            "instructions", "boardResearch", "targetChannelId")
    }
}

private fun AutoTriggerModel.showRefusal(error: Throwable) {
    val code = error.autoCode
    if (code == "BOARD_RESEARCH_AUTHORITY_REFUSED") {
        errors = mapOf("boardResearch" to when (error.autoDetails["reason"].text) {
            "unavailable" -> session.adminText("triggers.ticket.research.authorityUnavailable")
            "missing" -> session.adminText("triggers.ticket.research.authorityMissing")
            else -> session.adminText("triggers.ticket.research.authorityRefused")
        })
        formError = session.adminText("triggers.errors.fixMarkedFields")
        return
    }
    if (code != "TRIGGER_CONFIG_REFUSED") {
        if (isEmail && code == "EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED") joinId = form.channelId
        formError = (if (isEmail) emailWords(code) else null)
            ?: session.autoError(error, session.adminText("triggers.errors.saveFailed"))
        return
    }
    val placed = mutableMapOf<String, String>()
    val rest = mutableListOf<String>()
    for (refusal in refusals(error)) {
        val path = refusal["path"].text
        val root = path.takeWhile { it != '.' && it != '[' }
        val reason = when (refusal["code"].text) {
            "assignmentConflict" -> session.adminText("triggers.ticket.assignmentConflict")
            "manualConflict" -> session.adminText("triggers.ticket.manualConflict")
            "nativeOnly" -> session.adminText("triggers.ticket.nativeOnly")
            "noEpicTypes" -> session.adminText("triggers.ticket.noEpicTypes")
            else -> refusal["reason"].text
        }
        if (root in refusalFields) placed[root] = placed[root]?.let { "$it $reason" } ?: reason
        else rest += path + ": " + refusal["reason"].text
    }
    errors = placed
    formError = if (rest.isEmpty()) session.adminText("triggers.errors.fixMarkedFields") else rest.joinToString(" ")
}

/** The permission that lets an assistant answer one correspondent by itself (`email-reply-consent.ts`). */
internal object AutoEmailReplies {
    val DURATIONS = listOf("10m", "today", "30d", "forever")

    fun path(trigger: String): String = WORKFLOWS + "triggers/" + segment(trigger) + "/email-replies"

    fun word(lines: AutoLines, duration: String): String =
        lines.word(Auto.adminKey("emailTriggerReplies.duration" + duration), duration)

    /** Asked for and allowed at once: the person who presses is the one who decides. */
    suspend fun allow(
        session: AdminSession, trigger: String, sender: AutoValue, duration: String, project: String = "",
    ) {
        var body = autoObject("senderAccount" to sender)
        if (project.isNotEmpty()) body = body.setting("projectId", project)
        val view = session.autoSend("POST", path(trigger) + "/request", body)
        val asked = view["requests"].items.firstOrNull {
            it["state"].text == "pending" && AutoEmailForm.same(it["scope"]["senderAccount"], sender) &&
                it["scope"]["projectId"].text == project
        } ?: throw AutoFormRefusal(session.adminText("emailTriggerReplies.failed"))
        session.autoSend("POST", path(trigger) + "/" + segment(asked.id) + "/approve",
            autoObject("duration" to duration))
    }
}
