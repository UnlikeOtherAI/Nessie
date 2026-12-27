package works.nessie.chat

import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** What a trigger's page says about it, named from the records its ids point at (`useTriggerFacts`). */
internal class AutoTriggerFacts {
    val boards = AutoQuery()
    val types = AutoQuery()
    val space = AutoQuery()
    val pages = AutoQuery()
    val mailboxes = AutoQuery()
    val source = AutoQuery()
    private val conversation = AutoQuery()

    private fun boardsPath(trigger: AutoValue, registry: AutoTriggerRegistry): String? {
        val project = registry.channel(trigger["targetChannelId"].text)?.get("projectId")?.text.orEmpty()
        if (trigger["type"].text != "ticket_changed" || project.isEmpty()) return null
        return "/api/v1/tasks/projects/" + segment(project) + "/boards"
    }

    private fun spacePath(trigger: AutoValue): String? {
        val id = trigger["config"]["spaceId"].text
        if (trigger["type"].text != "document_changed" || id.isEmpty()) return null
        return "/api/v1/knowledge/spaces/" + segment(id)
    }

    private fun sourcePath(trigger: AutoValue): String? {
        val config = trigger["config"]
        val project = config["projectId"].text
        val id = config["sourceId"].text
        if (trigger["type"].text != "event" || config["event"].text != "board.issue_arrived") return null
        if (project.isEmpty() || id.isEmpty()) return null
        return "/api/v1/tasks/projects/" + segment(project) + "/sources/" + segment(id)
    }

    private fun threadPath(trigger: AutoValue, registry: AutoTriggerRegistry): String? {
        val id = trigger["targetThreadId"].text
        if (!registry.loaded || trigger["agentId"].text.isEmpty() || id.isEmpty()) return null
        if (id == registry.channel(trigger["targetChannelId"].text)?.get("defaultThreadId")?.text) return null
        return "/api/v1/agents/threads/" + segment(id) + "/conversation"
    }

    suspend fun load(session: AdminSession, trigger: AutoValue, registry: AutoTriggerRegistry) = coroutineScope {
        val config = trigger["config"]
        val project = boardsPath(trigger, registry)
        val board = config["boardId"].text
        val place = spacePath(trigger)
        val named = config["folderPageId"].text.isNotEmpty() || config["pageIds"].items.isNotEmpty()
        val reads = listOf(
            boards to project,
            types to if (project == null || board.isEmpty()) null else project + "/" + segment(board) + "/types",
            space to place,
            pages to if (place == null || !named) null else "$place/page-summaries",
            mailboxes to mailboxesPath(trigger),
            source to sourcePath(trigger),
            conversation to threadPath(trigger, registry),
        )
        for ((query, path) in reads) launch { query.load(session, path) }
    }

    fun rows(lines: AutoLines, trigger: AutoValue, registry: AutoTriggerRegistry, readOnly: Boolean) {
        target(lines, trigger, registry)
        AutoFactRows(lines, this, trigger).all(readOnly)
    }

    private fun target(lines: AutoLines, trigger: AutoValue, registry: AutoTriggerRegistry): Unit = with(lines) {
        val label = adminText("triggers.facts.target")
        val name = registry.target(trigger)
        if ((conversation.failure as? PageFailure)?.code == "HTTP_404") {
            return@with row("target", label, Auto.joined(name, adminText("triggers.target.conversationHidden")))
        }
        val record = conversation.data
        if (record == null || record.id != trigger["targetThreadId"].text || record["isGeneral"].yes) {
            return@with row("target", label, name)
        }
        val kind = record["source"]["kind"].text
        val own = record["title"].text
        val title = when {
            record["titleFrom"].text == "sourceLabel" && kind.isNotEmpty() ->
                word(Auto.adminKey("agentConversations.source." + kind), own)
            record["titleIsDefault"].yes -> adminText("agentConversations.newConversation")
            else -> own
        }
        val channel = Auto.filled(record["channel"].id) ?: trigger["targetChannelId"].text
        row("target", label, Auto.joined(name, title)) {
            session.open("/channels/" + segment(channel) + "/threads/" + segment(record.id))
        }
    }

    companion object {
        fun mailboxesPath(trigger: AutoValue): String? {
            val agent = trigger["agentId"].text
            val watched = trigger["config"]["watch"]["source"].text == "email"
            if (agent.isEmpty() || !watched && AutoEmailForm.of(trigger) == null) return null
            return "/api/v1/workflows/agents/" + segment(agent) + "/email-trigger-options"
        }
    }
}

/** The facts themselves, one row each; a fact with nothing to say is left out. */
private class AutoFactRows(
    private val lines: AutoLines, private val facts: AutoTriggerFacts, private val trigger: AutoValue,
) {
    private val config = trigger["config"]
    private val type = trigger["type"].text
    private val mail = AutoEmailForm.of(trigger)
    private val watched = TriggerFacts.isWatch(trigger.json)
    private var count = 0

    private fun adminText(key: String, vararg values: Pair<String, Any?>) = lines.adminText(key, *values)

    private fun add(label: String, value: String?) {
        if (!value.isNullOrEmpty()) lines.row("fact-" + count++, label, value)
    }

    fun all(readOnly: Boolean) {
        val sourced = !config["repositorySource"].isNull
        access(readOnly)
        if (sourced) from(config["repositorySource"])
        clock(sourced)
        when (type) {
            "ticket_changed" -> ticket()
            "document_changed" -> document()
            "event" -> event()
        }
        email()
        if (watched) watch()
    }

    private fun access(readOnly: Boolean) {
        if (trigger["agentId"].text.isEmpty() || trigger["visibility"].text.isEmpty()) return
        add(adminText("triggers.visibility.label"), when {
            !config["untrustedInput"].isNull -> adminText("triggers.intake.scope")
            !config["sentry"].isNull -> adminText("triggers.visibility.sentryFact")
            trigger["visibility"].text == "private" -> adminText("triggers.visibility.privateFact")
            type == "manual" -> adminText("triggers.visibility.teamManualFact")
            !readOnly && AutoTriggerState.canRun(trigger) -> adminText("triggers.visibility.teamRunNowFact")
            else -> adminText("triggers.visibility.teamFact")
        })
    }

    private fun from(source: AutoValue) {
        fun signals(names: List<String>) = names.joinToString(", ") {
            lines.word(Auto.adminKey("triggers.repository." + it), it)
        }.ifEmpty { "—" }
        val observed = source["observed"].strings
        val place = source["host"].text + "/" + source["repository"].text
        add(adminText("triggers.repository.name"), place + " #" + source["pr"].count + " → " + source["base"].text)
        add(adminText("triggers.repository.sender"), Auto.joined(source["actor"].text,
            if (AutoTriggerState.verified(source)) adminText("triggers.repository.verified")
            else adminText("triggers.repository.waiting")))
        add(adminText("triggers.repository.observed"), signals(observed))
        add(adminText("triggers.repository.poll"),
            signals(listOf("comments", "reviews", "checks").filter { it !in observed }))
    }

    private fun clock(sourced: Boolean) {
        val manual = trigger["privateManualStart"].yes
        val acts = manual || watched || mail != null || type in AutoTriggerForm.AGENT_ONLY ||
            config["managedMailSource"].text.isNotEmpty() || type == "event" && config["event"].text.isNotEmpty()
        if (!acts && !sourced) {
            add(adminText("triggers.facts.schedule"), AutoTriggerWords.summary(lines.session, trigger))
        }
        val next = trigger["nextRunAt"].text
        val timed = next.isNotEmpty() || type == "scheduled" || type == "interval"
        if (!trigger["done"].yes && trigger["status"].text == "active" && timed) {
            add(adminText("triggers.facts.nextRun"),
                if (next.isEmpty()) "—" else Auto.joined(lines.stamp(next), lines.relative(next)))
        }
        if (config["untrustedInput"].isNull && !manual && !sourced) {
            add(adminText("triggers.facts.lastFired"), lines.stamp(trigger["lastFiredAt"].text))
        }
        if (type == "event" && mail == null && !watched) {
            add(adminText("triggers.facts.events"), config["events"].strings.joinToString(", "))
        }
        if (type == "interval" || type == "scheduled") {
            add(adminText("triggers.facts.quietRuns"),
                if (config["rollingStatus"].yes) adminText("triggers.summary.rolling")
                else adminText("triggers.summary.eachRun"))
        }
    }

    private fun ticket() {
        val label = adminText("triggers.ticket.board")
        val chosen = config["boardId"].text
        if (chosen.isEmpty()) return add(label, adminText("triggers.ticket.facts.configNeedsAttention"))
        val board = facts.boards.data?.items?.firstOrNull { it.id == chosen }
        fun column(id: String): String = board?.get("columns")?.items?.firstOrNull { it.id == id }
            ?.let { lines.session.page.projColumnName(it.json) } ?: adminText("triggers.ticket.facts.removedColumn")
        val pickup = config["pickup"]["columnIds"].strings.map { column(it) }
        val assigned = config["onAssignment"].yes
        add(label, board?.get("name")?.text
            ?: if (facts.boards.fetching) "…" else adminText("triggers.ticket.facts.unavailableBoard"))
        add(adminText("triggers.ticket.facts.startsWork"), starts(pickup, assigned))
        val known = facts.types.data?.get("types")?.items.orEmpty()
        add(adminText("triggers.ticket.typesTitle"), config["typeIds"].strings.joinToString(", ") { id ->
            known.firstOrNull { it.id == id }?.get("name")?.text
                ?: adminText("triggers.ticket.facts.configNeedsAttention")
        })
        val kinds = config["follow"]["kinds"].strings
        val follows = AutoTicketForm.KINDS.filter { it in kinds }.joinToString(", ") {
            lines.word(Auto.adminKey("triggers.ticket.followKinds." + it), it).lowercase()
        }
        add(adminText("triggers.ticket.facts.wakesOn"),
            follows.ifEmpty { adminText("triggers.ticket.facts.nothing") })
        if (config["follow"]["includeSourceEvents"].yes) {
            add(adminText("triggers.ticket.facts.connectedBoard"),
                adminText("triggers.ticket.facts.connectedBoardWake"))
        }
        val ends = config["endOn"].items.joinToString(", ") { end ->
            when {
                end.id.isNotEmpty() -> column(end.id)
                end["category"].text == "todo" -> adminText("triggers.ticket.anyTodoColumn")
                else -> adminText("triggers.ticket.anyDoneColumn")
            }
        }
        add(adminText("triggers.ticket.facts.endsWork"),
            if (ends.isEmpty()) adminText("triggers.ticket.facts.never")
            else adminText("triggers.ticket.facts.ends", "columns" to ends))
        if (config["admission"].text != "assignment_and_column" && assigned && pickup.isNotEmpty()) {
            add(adminText("triggers.ticket.facts.startsWork"), adminText("triggers.ticket.onAssignment"))
        }
    }

    private fun starts(pickup: List<String>, assigned: Boolean): String {
        val columns = "columns" to pickup.joinToString(", ")
        return when {
            config["admission"].text == "manual" -> adminText("triggers.ticket.manual")
            config["admission"].text == "assignment_and_column" ->
                Auto.joined(adminText("triggers.ticket.both"), *pickup.toTypedArray())
            pickup.isEmpty() && assigned -> adminText("triggers.ticket.onAssignment")
            pickup.isEmpty() -> adminText("triggers.ticket.facts.neverStarts")
            config["pickup"]["assignOnPickup"].yes -> adminText("triggers.ticket.facts.startsAndAssigns", columns)
            else -> adminText("triggers.ticket.facts.starts", columns)
        }
    }

    private fun document() {
        val watches = adminText("triggers.document.facts.watches")
        if (config["spaceId"].text.isEmpty()) {
            return add(watches, adminText("triggers.document.facts.configNeedsAttention"))
        }
        fun title(id: String): String {
            val page = facts.pages.data?.items?.firstOrNull { it.id == id }
            return when {
                page != null -> page["title"].text
                facts.space.failure != null || facts.pages.failure != null ->
                    adminText("triggers.document.facts.unreadablePage")
                facts.pages.data == null -> "…"
                else -> adminText("triggers.document.facts.removedPage")
            }
        }
        add(adminText("triggers.document.space"), facts.space.data?.get("name")?.text
            ?: if (facts.space.failure == null) "…" else adminText("triggers.document.facts.unreadableSpace"))
        Auto.filled(config["folderPageId"].text)?.let { add(adminText("triggers.document.folder"), title(it)) }
        add(adminText("triggers.document.pages"), config["pageIds"].strings.joinToString(", ") { title(it) })
        val labels = config["labels"].strings
        if (labels.isNotEmpty()) {
            add(adminText("triggers.document.labels"),
                adminText("triggers.document.facts.labelFilter", "labels" to labels.joinToString(", ")))
        }
        val kinds = config["kinds"].strings
        val word = when {
            "file" in kinds && "document" in kinds -> adminText("triggers.document.kinds.both")
            "file" in kinds -> adminText("triggers.document.kinds.file.label").lowercase()
            else -> adminText("triggers.document.kinds.document.label").lowercase()
        }
        add(watches, adminText("triggers.document.facts.watchSummary", "kinds" to word))
        add(adminText("triggers.document.facts.wakesAgent"), adminText("triggers.document.facts.wakeSummary",
            "window" to lines.quiet(config["quietSeconds"].count),
            "action" to if (config["fireOn"].text == "publish") adminText("triggers.document.action.publish")
                else adminText("triggers.document.action.save")))
        add(adminText("triggers.document.facts.agentEdits"),
            if (config["includeAgentEdits"].yes) adminText("triggers.document.facts.otherAgentEdits")
            else adminText("triggers.document.facts.peopleEdits"))
    }

    private fun event() {
        val name = config["event"].text
        if (name.isEmpty()) return
        val label = adminText("triggers.facts.event")
        val event = AutoTriggerEvent.named(name) ?: return add(label, name)
        val issue = name == "board.issue_arrived"
        val subject = event.subject(lines.session)
        add(label, event.label(lines.session))
        add(adminText("triggers.facts.eventDoes"), event.about(lines.session))
        if (issue) {
            add(adminText("triggers.facts.listensTo"),
                facts.source.data?.get("name")?.text ?: adminText("triggers.fields.issueSource"))
            add(adminText("triggers.fields.instructions"), config["instructions"]["general"].text)
        } else if (!event.scoped) {
            add(adminText("triggers.facts.listensTo"),
                event.listensTo(lines.session) ?: adminText("triggers.facts.wholeOrganisation"))
        }
        add(adminText("triggers.facts.threads"), adminText("triggers.facts.subjectThreads", "subject" to subject))
        if (!issue && event.perHour != null && event.perDay != null) {
            add(adminText("triggers.facts.wakeLimit"), adminText("triggers.facts.wakeLimitValue",
                "perHour" to event.perHour, "perDay" to event.perDay, "subject" to subject))
        }
        if (event.untrusted && !issue) {
            add(adminText("triggers.facts.received"), adminText("triggers.facts.untrusted"))
        }
        when (config["mode"].text) {
            "suggest" -> add(adminText("triggers.facts.mode"), adminText("triggers.fields.modeSuggest"))
            "automatic" -> add(adminText("triggers.facts.mode"), adminText("triggers.fields.modeAutomatic"))
        }
    }

    private fun unnamedMailbox(): String = when {
        facts.mailboxes.failure != null -> adminText("triggers.emailReceived.sourceError")
        facts.mailboxes.data == null -> "…"
        else -> adminText("triggers.emailReceived.sourceUnavailable")
    }

    private fun email() {
        if (mail == null) return
        add(adminText("triggers.fields.internalEvent"), adminText("triggers.emailReceived.label"))
        add(adminText("triggers.emailReceived.mailbox"),
            mail.choice(facts.mailboxes.data)?.get("label")?.text ?: unnamedMailbox())
        if (!mail.sender.isNull) {
            val known = mail.correspondent(facts.mailboxes.data)?.let { AutoEmailForm.address(it["label"].text) }
            add(adminText("triggers.emailReceived.correspondent"), known ?: unnamedMailbox())
        }
        add(adminText("triggers.emailReceived.action"), when (mail.behavior) {
            "review" -> adminText("triggers.emailReceived.review")
            "draft" -> adminText("triggers.emailReceived.draft")
            else -> adminText("triggers.emailReceived.automatic")
        })
    }

    private fun watch() {
        val watch = config["watch"]
        if (watch["until"].text.isEmpty()) return
        val email = watch["source"].text == "email"
        val filter = config["filter"]
        add(adminText("triggers.watch.facts.source"),
            if (email) adminText("triggers.watch.source.email") else adminText("triggers.watch.source.slack"))
        if (email) {
            val id = filter["connectionId"].text
            val account = facts.mailboxes.data?.get("accounts")?.items?.firstOrNull {
                id.isNotEmpty() && it["account"].id == id
            }
            add(adminText("triggers.emailReceived.mailbox"), account?.get("label")?.text ?: unnamedMailbox())
            add(adminText("triggers.watch.facts.from"), watch["from"].strings.joinToString(", "))
        }
        val place = adminText("triggers.watch.facts.where")
        if (filter["threadId"].text.isNotEmpty()) {
            add(place, if (email) adminText("triggers.watch.where.emailThread")
                else adminText("triggers.watch.where.slackThread"))
        } else if (filter["conversationId"].text.isNotEmpty()) {
            add(place, adminText("triggers.watch.where.slackConversation"))
        }
        add(adminText("triggers.watch.facts.instructions"), config["prompt"].text)
        add(adminText("triggers.watch.facts.until"), lines.stamp(watch["until"].text))
        add(adminText("triggers.watch.facts.wakes"),
            if (watch["repeat"].yes) adminText("triggers.watch.wakes.every")
            else adminText("triggers.watch.wakes.first"))
    }
}

/** What a trigger's state allows. */
internal object AutoTriggerState {
    /** A ticket, document, catalogue event or email trigger has nothing of its own to run. */
    fun canRun(trigger: AutoValue): Boolean {
        val config = trigger["config"]
        val type = trigger["type"].text
        if (trigger["done"].yes || trigger["status"].text != "active") return false
        if (type in AutoTriggerForm.AGENT_ONLY) return false
        if (TriggerFacts.isWatch(trigger.json) || TriggerFacts.isEmailReceived(trigger.json)) return false
        if (type == "event" && config["event"].text.isNotEmpty()) return false
        return listOf("sentry", "repositorySource", "untrustedInput").all { config[it].isNull }
    }

    /** The sender signs what it sends, so there is no key of ours to copy. */
    fun signed(trigger: AutoValue): Boolean =
        !trigger["config"]["sentry"].isNull || trigger["hasWebhookSigningSecret"].yes

    /** The host has proved this very callback (`repositoryVerified`). */
    fun verified(source: AutoValue): Boolean =
        listOf("hookId", "proof", "callbackId").all { source[it].text.isNotEmpty() } &&
            source["subscribed"].items.isNotEmpty() && source["proofGeneration"] == source["generation"] &&
            source["proofHookId"] == source["hookId"] && source["proofCallbackId"] == source["callbackId"] &&
            !source["needsRepair"].yes && source["pendingInstall"].isNull && source["setupUntil"].isNull

    /** The address, as the repository's own settings list it (`repositoryCallbackLabel`). */
    fun callback(source: AutoValue, trigger: String): String {
        val endpoint = source["callbackOrigin"].text + "/api/triggers/" + trigger + "/webhook"
        val marks = listOf(source["callbackId"].text, source["pendingInstall"]["target"].text)
            .filter { it.isNotEmpty() }.distinct()
        val hook = source["hookId"].text
        val at = if (marks.isEmpty()) endpoint else marks.joinToString(" / ") { "$endpoint?attempt=$it" }
        return if (hook.isEmpty()) at else "#$hook $at"
    }
}
