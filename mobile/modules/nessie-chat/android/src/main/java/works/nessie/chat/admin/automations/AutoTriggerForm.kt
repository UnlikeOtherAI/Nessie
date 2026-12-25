package works.nessie.chat

/** Why a form cannot be sent, and on which field. */
internal class AutoFormRefusal(override val message: String, val field: String? = null) : Exception(message)

/** A ticket trigger's settings while they are edited (`ticket-trigger-form.ts`). */
internal data class AutoTicketForm(
    val boardId: String = "",
    /** Chosen only for a private agent; the server takes the project from the board. */
    val projectId: String = "",
    val pickup: List<String> = emptyList(),
    val assignOnPickup: Boolean = true,
    val kinds: List<String> = listOf("comment", "description", "moved", "thread_message", "document"),
    val sourceEvents: Boolean = false,
    val endOnTodo: Boolean = false,
    val endOnDone: Boolean = true,
    val endColumns: List<String> = emptyList(),
    /** Empty: an assignment or a column starts the work. */
    val admission: String = "",
    val onAssignment: Boolean = true,
    val types: List<String> = emptyList(),
    val instructions: String = "",
    /** null: never set, so it is not sent. `NULL` turns it off. */
    val research: AutoValue? = null,
) {
    fun ends(column: AutoValue): Boolean {
        val category = column["category"].text
        return endOnTodo && category == "todo" || endOnDone && category == "done" || column.id in endColumns
    }

    private val researchHolds: Boolean get() {
        if (research == null || research.isNull) return true
        val tools = research["crmRegistryEntryIds"].strings
        val reads = research["crmReadRegistryEntryIds"].strings
        val named = listOf("coordinatorAgentId", "readyTriggerId", "readyColumnId").all {
            research[it].text.isNotEmpty()
        }
        return named && tools.isNotEmpty() && reads.isNotEmpty() && tools.size <= 100 && tools.containsAll(reads)
    }

    fun config(session: AdminSession): AutoValue {
        if (boardId.isEmpty()) throw AutoFormRefusal(session.adminText("triggers.ticket.errors.board"), "boardId")
        if (admission == "assignment_and_column" && pickup.isEmpty()) {
            throw AutoFormRefusal(session.adminText("triggers.ticket.bothHint"), "pickup")
        }
        val general = instructions.trim()
        if (general.isEmpty()) {
            throw AutoFormRefusal(session.adminText("triggers.ticket.errors.instructions"), "instructions")
        }
        if (!researchHolds) {
            throw AutoFormRefusal(session.adminText("triggers.ticket.research.incomplete"), "boardResearch")
        }
        val ends = buildList {
            if (endOnTodo) add(autoObject("category" to "todo"))
            if (endOnDone) add(autoObject("category" to "done"))
            endColumns.forEach { add(autoObject("id" to it)) }
        }
        val start = autoObject(
            "assignOnPickup" to assignOnPickup, "columns" to pickup.map { autoObject("id" to it) })
        val config = autoObject(
            "boardId" to boardId, "pickup" to if (pickup.isEmpty()) null else start,
            "follow" to autoObject("includeSourceEvents" to sourceEvents, "kinds" to kinds), "endOn" to ends,
            "onAssignment" to onAssignment, "typeIds" to types, "instructions" to autoObject("general" to general))
        val admitted = if (admission.isEmpty()) config else config.setting("admission", admission)
        return if (research == null) admitted else admitted.setting("boardResearch", research)
    }

    companion object {
        val KINDS = listOf(
            "comment", "description", "moved", "thread_message", "document", "priority", "labels", "assignee")

        fun of(config: AutoValue): AutoTicketForm {
            if (config["boardId"].text.isEmpty()) return AutoTicketForm()
            val kinds = config["follow"]["kinds"]
            val ends = config["endOn"].items
            return AutoTicketForm(
                boardId = config["boardId"].text,
                pickup = config["pickup"]["columnIds"].strings,
                assignOnPickup = config["pickup"].isNull || config["pickup"]["assignOnPickup"].raw != false,
                kinds = if (kinds.raw is List<*>) kinds.strings else AutoTicketForm().kinds,
                sourceEvents = config["follow"]["includeSourceEvents"].yes,
                endOnTodo = ends.any { it["category"].text == "todo" },
                endOnDone = ends.any { it["category"].text == "done" },
                endColumns = ends.map { it.id }.filter { it.isNotEmpty() },
                admission = config["admission"].text.takeIf { it != "legacy" }.orEmpty(),
                onAssignment = config["onAssignment"].yes,
                types = config["typeIds"].strings,
                instructions = config["instructions"]["general"].text,
                research = config.fields["boardResearch"],
            )
        }
    }
}

/** A document trigger's settings while they are edited (`document-trigger-form.ts`). */
internal data class AutoDocumentForm(
    val spaceId: String = "",
    val folderId: String = "",
    val pages: List<String> = emptyList(),
    val labels: List<String> = emptyList(),
    val kinds: List<String> = listOf("document", "file"),
    val fireOn: String = "save",
    val quiet: String = "180",
    val agentEdits: Boolean = false,
    val instructions: String = "",
) {
    /** An edit is merged over the stored settings, so only null takes a narrowing away. */
    fun config(session: AdminSession, editing: Boolean): AutoValue {
        if (kinds.isEmpty()) throw AutoFormRefusal(session.adminText("triggers.document.errors.kinds"), "kinds")
        if (pages.size > MAX_PAGES) {
            throw AutoFormRefusal(
                session.adminText("triggers.document.errors.pageLimit", "max" to MAX_PAGES), "pageIds")
        }
        val named = labels.map { it.trim() }.filter { it.isNotEmpty() }.distinctBy { it.lowercase() }
        if (named.size > MAX_LABELS) {
            throw AutoFormRefusal(
                session.adminText("triggers.document.errors.labelLimit", "max" to MAX_LABELS), "labels")
        }
        val seconds = quiet.trim().toIntOrNull()
        if (seconds == null || seconds !in QUIET) {
            throw AutoFormRefusal(session.adminText("triggers.document.errors.quietWindow",
                "min" to QUIET.first, "max" to QUIET.last), "quietSeconds")
        }
        val general = instructions.trim()
        if (general.isEmpty()) {
            throw AutoFormRefusal(session.adminText("triggers.document.errors.instructions"), "instructions")
        }
        var config = autoObject(
            "kinds" to kinds, "fireOn" to fireOn, "quietSeconds" to seconds, "includeAgentEdits" to agentEdits,
            "instructions" to autoObject("general" to general))
        if (spaceId.isNotEmpty()) config = config.setting("spaceId", spaceId)
        val narrowings = listOf(
            "folderPageId" to folderId.ifEmpty { null }, "pageIds" to pages.ifEmpty { null },
            "labels" to named.ifEmpty { null })
        for ((name, value) in narrowings) {
            if (value != null || editing) config = config.setting(name, value ?: AutoValue.NULL)
        }
        return config
    }

    companion object {
        const val MAX_PAGES = 50
        const val MAX_LABELS = 20
        private val QUIET = 10..3600

        fun of(config: AutoValue): AutoDocumentForm {
            if (config["spaceId"].text.isEmpty()) return AutoDocumentForm()
            val kinds = config["kinds"]
            return AutoDocumentForm(
                config["spaceId"].text, config["folderPageId"].text, config["pageIds"].strings,
                config["labels"].strings,
                kinds = if (kinds.raw is List<*>) kinds.strings else listOf("document", "file"),
                fireOn = config["fireOn"].text.ifEmpty { "save" },
                quiet = config["quietSeconds"].number?.toInt()?.toString() ?: "180",
                agentEdits = config["includeAgentEdits"].yes,
                instructions = config["instructions"]["general"].text,
            )
        }
    }
}

/** What a webhook trigger listens to (`webhook-trigger-form.ts`). No secret is ever kept here. */
internal data class AutoWebhookForm(
    val source: String = "generic",
    val categories: String = "",
    val crm: Boolean = false,
    val objectType: String = "",
    val titleField: String = "",
    val categoryField: String = "",
    val sentry: AutoValue = autoObject(
        "organizationSlug" to "", "mode" to "new_issues", "projectId" to "", "boardId" to "", "bugTypeId" to "",
        "routes" to listOf(ROUTE)),
) {
    /** The settings of an intake, or a refusal when they do not hold. */
    fun intake(session: AdminSession): AutoValue {
        val refusal = AutoFormRefusal(session.adminText("triggers.intake.invalid"))
        val names = categories.split(",").map { it.trim() }
        val fine = names.all { it.length in 1..48 && CATEGORY.matches(it) }
        if (!fine || names.size !in 2..8 || names.distinct().size != names.size) throw refusal
        if (!crm) return autoObject("categories" to names)
        val whole = listOf(objectType, titleField, categoryField).all {
            CRM_SLUG.matches(it) && it != "constructor" && it != "prototype"
        }
        if (!whole || titleField == categoryField) throw refusal
        return autoObject("categories" to names, "crm" to autoObject(
            "objectType" to objectType, "titleField" to titleField, "categoryField" to categoryField))
    }

    fun sentrySettings(session: AdminSession): AutoValue {
        val organization = sentry["organizationSlug"].text.trim()
        val routes = sentry["routes"].items
        val slugs = routes.map { it["projectSlug"].text.trim() }
        val placed = listOf("projectId", "boardId", "bugTypeId").all { sentry[it].text.isNotEmpty() }
        val routed = slugs.all { SENTRY_SLUG.matches(it) } && routes.all { it["epicId"].text.isNotEmpty() }
        if (!placed || !routed || routes.size !in 1..100 || slugs.distinct().size != slugs.size ||
            !SENTRY_SLUG.matches(organization)) {
            throw AutoFormRefusal(session.adminText("triggers.sentry.invalid"))
        }
        return autoObject(
            "organizationSlug" to organization, "mode" to sentry["mode"].text,
            "projectId" to sentry["projectId"].text, "boardId" to sentry["boardId"].text,
            "bugTypeId" to sentry["bugTypeId"].text,
            "routes" to routes.map {
                autoObject("projectSlug" to it["projectSlug"].text.trim(), "epicId" to it["epicId"].text)
            })
    }

    companion object {
        val ROUTE = autoObject("projectSlug" to "", "epicId" to "")
        private val CATEGORY = Regex("[\\p{L}\\p{M}\\p{N} _-]+")
        private val CRM_SLUG = Regex("[a-z][a-z0-9_]{0,62}")
        private val SENTRY_SLUG = Regex("[a-z0-9_-]{1,200}")

        fun of(config: AutoValue): AutoWebhookForm {
            val intake = config["untrustedInput"]
            return when {
                "untrustedInput" in config.fields -> AutoWebhookForm(
                    "untrusted", intake["categories"].strings.joinToString(", "), !intake["crm"].isNull,
                    intake["crm"]["objectType"].text, intake["crm"]["titleField"].text,
                    intake["crm"]["categoryField"].text)
                !config["repositorySource"].isNull -> AutoWebhookForm("repository")
                !config["sentry"].isNull -> AutoWebhookForm("sentry", sentry = config["sentry"])
                else -> AutoWebhookForm()
            }
        }
    }
}

/** An email watch's settings (`email-trigger-form.ts`). */
internal data class AutoEmailForm(
    val account: AutoValue = AutoValue.NULL,
    /** An older filter names only an id. */
    val legacyAccountId: String = "",
    val sender: AutoValue = AutoValue.NULL,
    val behavior: String = "review",
    val duration: String = "30d",
    val legacy: Boolean = false,
) {
    fun choice(options: AutoValue?): AutoValue? = options?.get("accounts")?.items?.firstOrNull { row ->
        if (account.isNull) legacyAccountId.isNotEmpty() && row["account"].id == legacyAccountId
        else same(row["account"], account)
    }

    fun correspondent(options: AutoValue?): AutoValue? =
        options?.get("correspondents")?.items?.firstOrNull { same(it["account"], sender) }

    companion object {
        /** Null: not an email trigger, or a watch the assistant keeps itself. */
        fun of(trigger: AutoValue): AutoEmailForm? {
            val config = trigger["config"]
            if (!TriggerFacts.isEmailReceived(trigger.json) || "watch" in config.fields) return null
            val source = config["emailSource"]
            if (source["account"].id.isNotEmpty()) {
                val saved = config["emailReplyBehavior"].text
                return AutoEmailForm(source["account"], sender = source["senderAccount"],
                    behavior = if (saved == "draft" || saved == "automatic") saved else "review")
            }
            val routing = config["mailboxRouting"]
            val filter = config["filter"]
            val id = routing["accountId"].text.ifEmpty { filter["connectionId"].text }
            val kind = when {
                routing["source"].text == "mailbox" || filter["source"].text == "mailbox" -> "mailbox"
                routing["source"].text == "provider" || filter["provider"].text in listOf("google", "microsoft") ->
                    "provider"
                else -> ""
            }
            val account = if (id.isEmpty() || kind.isEmpty()) AutoValue.NULL else autoObject("id" to id, "kind" to kind)
            return AutoEmailForm(account, id, legacy = true)
        }

        fun same(left: AutoValue, right: AutoValue): Boolean =
            left.id.isNotEmpty() && left.id == right.id && left["kind"] == right["kind"]

        /** "Work · me@example.com" is that address. */
        fun address(label: String): String = label.substringAfterLast(" · ")

        fun routeId(choice: AutoValue): String =
            (if (choice["account"]["kind"].text == "provider") "comms" else "mailbox") + ":" + choice["account"].id

        fun settings(choice: AutoValue): String =
            (if (choice["personal"].yes) "/settings/accounts/" else "/admin/email-addresses/") + routeId(choice)
    }
}
