package works.nessie.chat

import android.icu.text.CompactDecimalFormat
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun DevTicket(session: PageSession, id: String) {
    val actions = rememberActions()
    val context = LocalContext.current
    LaunchedEffect(session.route.owner, id) {
        DevSnapshots.prefetch(context, session, this, "$DEV_API/placement/${segment(id)}")
    }
    val read = devRead(session, "$DEV_API/work/${segment(id)}", actions) { 10_000L }
    val key = read.value?.text("key").orEmpty()
    // Only its live verification is read and shown here: the ticket is worked on from its board.
    val checks = rememberActions()
    val store = remember(session, id) {
        TicketStore(session, checks, projectId = "", openedBoardId = null, taskId = id, canWrite = false)
            .also { it.onOpenRoute = session::open }
    }
    // A ticket that moves on may have been merged or deployed, so its checks are read again.
    val stage = read.value?.text("stage")
    LaunchedEffect(store, checks.version, stage) { if (stage != null) store.readVerification() }
    DevScreen(
        session, key.takeIf { it.isNotBlank() && it != id } ?: session.dev("ticket.title"), actions,
        onRefresh = {
            checks.refresh()
            actions.refresh()
        },
    ) {
        DevReadResult(session, read, actions, "ticket.loadError") { ticket ->
            TicketLiveVerification(store)
            NessieCard {
                NessieCardHeader(ticket.text("title"), status = session.devWord("workStage", ticket.text("stage")))
                CardText(devDetails(ticket.obj("project").text("name"), ticket.obj("board").text("name")))
                CardText(session.devWord("stageReason", ticket.text("stageReason")))
                val agent = ticket.obj("agent").text("name")
                if (agent.isNotEmpty()) NessieText(session.dev("ticket.workedBy", "name" to agent))
                val pr = ticket.obj("pullRequest")
                if (pr.text("url").startsWith("https://")) CardLink(session, devDetails(
                    session.dev("ticket.pullRequest", "number" to pr.optInt("number")), devPullState(session, pr),
                ), pr.text("url"))
                CardLink(session, session.dev("ticket.openTicket"), ticket.text("ticketPath"))
                CardLink(session, session.dev("ticket.openConversation"), ticket.text("threadPath"))
                CardLink(session, session.dev("workflows.v2.ticket"),
                    "/admin/automations/workflows/designer?schema=2&view=ticket&ticket=${segment(id)}")
            }
            val sessions = ticket.rows("sessions")
            sessions.filter { !it.isNull("waiting") }.forEach { item ->
                NessieNotice(session.dev("ticket.waiting." + item.obj("waiting").text("kind"),
                    "title" to item.text("title")), tone = NessieTone.Warning) {
                    if (item.text("source") == "t3") {
                        CardLink(session, session.dev("ticket.answerInT3"),
                            item.text("openUrl").takeIf { it.startsWith("https://") }.orEmpty())
                    } else CardLink(session, session.dev("ticket.answerHere"), item.text("watchPath"))
                }
            }
            NessieCard {
                NessieCardHeader(session.dev("ticket.sessions.title"))
                NessieText(session.dev("ticket.sessions.description"))
                if (sessions.isEmpty()) NessieText(session.dev("ticket.noSessions"))
                val roots = sessions.filter { child -> sessions.none { it.id == child.text("parentId") } }
                val ordered = roots.flatMap { root ->
                    listOf(root) + sessions.filter { it.text("parentId") == root.id }
                }
                (ordered + sessions).distinctBy { it.id }.forEach { item ->
                    val target = if (item.text("source") == "t3") {
                        "${devTicketPath(id)}/sessions/${segment(item.id)}"
                    } else item.text("watchPath")
                    DevSessionRow(session, item, target)
                    DevSessionActions(session, item, actions)
                }
            }
            val builds = ticket.optJSONObject("builds")
            if (builds != null && (builds.rows("jobs").isNotEmpty() || !builds.isNull("coverage"))) {
                NessieCard {
                    NessieCardHeader(session.dev("machines.columns.builds"))
                    val coverage = builds.optJSONObject("coverage")
                    if (coverage != null) {
                        NessieText(session.devWord("build.revision", coverage.text("status")),
                            role = NessieTextRole.Caption)
                        val head = coverage.text("head")
                        NessieText(devDetails(session.dev("build.revision.current"),
                            head.ifEmpty { session.dev("sessionState.unknown") }.take(12)),
                            role = NessieTextRole.Caption)
                    }
                    builds.rows("jobs").forEach { job ->
                        NessieListRow(job.text("name").ifEmpty { session.dev("machines.columns.builds") },
                            subtitle = job.text("project"),
                            meta = devDetails(session.devWord("build.phase", job.text("phase")),
                                session.devWord("build.sign", job.text("sign"))))
                    }
                }
            }
            ticket.optJSONObject("usage")?.let { DevTicketUsage(session, it) }
            DevPlacement(session, id)
            NessieCard {
                NessieCardHeader(session.dev("ticket.events.title"))
                val events = ticket.rows("events")
                if (events.isEmpty()) NessieText(session.dev("ticket.events.none"))
                events.forEach { event ->
                    val line = if (event.text("kind").startsWith("repository_feedback")) {
                        val status = event.text("repositoryFeedbackStatus").ifEmpty {
                            when (event.text("kind")) {
                                "repository_feedback_sent" -> "sent"
                                "repository_feedback_unverified" -> "unverified"
                                else -> "observed"
                            }
                        }
                        devDetails(event.text("detail"), session.dev("triggers.repository.feedback.$status"))
                    } else listOfNotNull(
                        session.devWord("ticket.events.kind", event.text("kind")).ifBlank { null },
                        event.text("detail").ifBlank { null }).joinToString(": ")
                    NessieListRow(line, subtitle = session.copy.date(event.text("at")))
                    val trigger = event.text("repositoryTriggerId")
                    if (trigger.isNotEmpty()) {
                        PageButton(session.dev("triggers.facts.recentDeliveries"), margin = false) {
                            session.open("/admin/automations/triggers/${segment(trigger)}")
                        }
                    }
                }
            }
        }
    }
}

/** What the ticket used across Nessie agents (billed vs non-billed) and external coding harnesses. */
@Composable
private fun DevTicketUsage(session: PageSession, usage: JSONObject) {
    fun amount(row: JSONObject, name: String, incomplete: Boolean): String {
        if (row.isNull(name)) return session.dev("ticket.usage.notReported")
        val compact = CompactDecimalFormat.getInstance(session.copy.locale, CompactDecimalFormat.CompactStyle.SHORT)
            .apply { maximumFractionDigits = 1 }.format(row.optLong(name))
        return if (incomplete) session.dev("ticket.usage.atLeast", "amount" to compact) else compact
    }
    fun count(row: JSONObject, name: String, key: String) = row.optInt(name).takeIf { it > 0 }
        ?.let { session.dev("ticket.usage.$key", "amount" to it) }.orEmpty()
    fun providerLabel(provider: String): String =
        if (provider.isBlank()) "" else session.devWord("ticket.usage.provider", provider).ifBlank { provider }
    NessieCard {
        NessieCardHeader(session.dev("ticket.usage.title"))
        NessieText(session.dev("ticket.usage.description"))
        val agentRows = usage.rows("agentRows")
        if (agentRows.isNotEmpty()) {
            NessieText(session.dev("ticket.usage.nessie.title"), role = NessieTextRole.Caption)
            NessieText(session.dev("ticket.usage.nessie.description"), role = NessieTextRole.Caption)
            agentRows.forEach { row ->
                val billing = session.devWord("ticket.usage.nessie.billing", row.text("billing"))
                val inp = amount(row, "inputTokens", false)
                val cached = amount(row, "cacheReadTokens", false)
                val out = amount(row, "outputTokens", false)
                NessieListRow(
                    row.text("model").ifBlank { session.dev("ticket.usage.unknownModel") },
                    subtitle = devDetails(billing, row.text("provider"),
                        session.dev("ticket.usage.nessie.calls", "amount" to row.optInt("calls"))) + "\n" +
                        devDetails(session.dev("ticket.usage.line.input", "amount" to inp),
                            session.dev("ticket.usage.line.cached", "amount" to cached),
                            session.dev("ticket.usage.line.output", "amount" to out)),
                    titleLines = 3, subtitleLines = 6)
            }
        }
        val rows = usage.rows("rows")
        if (rows.isNotEmpty() || agentRows.isEmpty()) {
            NessieText(session.dev("ticket.usage.harnesses.title"), role = NessieTextRole.Caption)
            NessieText(session.dev("ticket.usage.harnesses.description"), role = NessieTextRole.Caption)
            if (rows.isEmpty()) NessieText(session.dev("ticket.usage.none"))
            rows.forEach { row ->
                val names = row.optJSONArray("models")
                val models = (0 until (names?.length() ?: 0)).joinToString(", ") { names!!.optString(it) }
                val incomplete = row.optInt("incompleteRuns") > 0
                val inp = amount(row, "inputTokens", incomplete)
                val cached = amount(row, "cacheReadTokens", incomplete)
                val out = amount(row, "outputTokens", incomplete)
                NessieListRow(
                    devDetails(models.ifBlank { session.dev("ticket.usage.unknownModel") }, row.text("effort")),
                    subtitle = devDetails(session.devWord("sessionRole", row.text("role")),
                        providerLabel(row.text("provider")), count(row, "runs", "runs"),
                        count(row, "failedRuns", "failed"), count(row, "restarts", "restarts")) + "\n" +
                        devDetails(session.dev("ticket.usage.line.input", "amount" to inp),
                            session.dev("ticket.usage.line.cached", "amount" to cached),
                            session.dev("ticket.usage.line.output", "amount" to out)),
                    titleLines = 3, subtitleLines = 6)
            }
            val missing = usage.optInt("missingRuns")
            if (missing > 0) NessieText(session.dev("ticket.usage.missing", "amount" to missing))
        }
    }
}

internal fun PageSession.devSessionStatus(item: JSONObject): String =
    devWord("sessionWaiting", item.obj("waiting").text("kind"))
        .ifBlank { devWord("sessionState", item.text("state")) }

@Composable
internal fun DevSessionRow(session: PageSession, item: JSONObject, target: String) {
    val lineage = item.optJSONObject("lineage")
    NessieListRow(item.text("title"), subtitle = devDetails(
        session.devWord("sessionRole", item.text("role")), session.devWord("sessionSource", item.text("source")),
        item.obj("organize").obj("group").text("name"), accountsAgo(session, item.text("updatedAt")),
        item.obj("machine").text("label"), item.text("model"),
    ), subtitleLines = 3, meta = session.devSessionStatus(item),
        accessory = if (target.isBlank()) null else NessieRowAccessory.Chevron,
        onClick = if (target.isBlank()) null else ({ session.open(target) }))
    lineage?.let { row -> session.writerLineage(row).forEach { NessieText(it, role = NessieTextRole.Caption) } }
    // A wait this app cannot answer says where it is answered.
    if (item.optJSONObject("waiting")?.optBoolean("answerableHere") == false) {
        NessieText(session.devWord("sessionAnswerIn", item.text("source")), role = NessieTextRole.Caption)
    }
}

/** Opening the thread in T3 Code and moving it on its shelves, under the row they are about. */
@Composable
private fun DevSessionActions(session: PageSession, item: JSONObject, actions: PageActions) {
    val link = item.text("openUrl").takeIf { it.startsWith("https://") }.orEmpty()
    CardLink(session, session.dev("ticket.openInT3"), link)
    if (item.text("source") == "t3" && item.obj("organize").optBoolean("canOrganize") && !item.isNull("machine")) {
        DevOrganizeMenu(
            session, DevOrganizeSubject.session(item), actions, ticketScope = true, moved = actions::refresh)
    }
}

private fun devPullState(session: PageSession, pull: JSONObject) = if (pull.text("state") == "open") {
    session.devWord("pull.checks", pull.text("checks")).ifBlank { session.dev("pull.open") }
} else session.devWord("pull", pull.text("state"))

/** A ticket's pull request, and the branch of the writer that holds the ticket now. */
@Composable
internal fun DevPullLink(session: PageSession, ticket: JSONObject) {
    val writer = ticket.rows("sessions").map { it.obj("lineage") }.firstOrNull { it.optBoolean("active") }
    if (writer != null && writer.text("branch").isNotEmpty()) {
        NessieText(session.writerLineage(writer).first(), role = NessieTextRole.Caption)
    }
    val pull = ticket.obj("pullRequest")
    if (pull.text("url").startsWith("https://")) CardLink(
        session, devDetails("#${pull.optInt("number")}", devPullState(session, pull)), pull.text("url"))
}

@Composable
private fun DevPlacement(session: PageSession, id: String) {
    val actions = rememberActions()
    val path = "$DEV_API/placement/${segment(id)}"
    val read = devRead(session, path, actions)
    fun save(platform: String, machine: String) {
        actions.submit(path, session.dev("placement.saveError")) {
            session.exchange(path, "PUT",
                cardJson("platform" to platform.ifBlank { null }, "pinnedMachineId" to machine.ifBlank { null }))
            actions.refresh()
        }
    }
    NessieCard {
        NessieCardHeader(session.dev("placement.title"))
        NessieText(session.dev("placement.description"))
        actions.error?.let { NessieErrorState(it) }
        DevReadResult(session, read, actions, "placement.loadError") { data ->
            val placement = data.obj("placement")
            val choices = data.rows("options")
            val platform = placement.text("platform")
            val machine = placement.text("pinnedMachineId")
            val editable = data.optBoolean("canEdit") && actions.busy == null && !read.loading
            DevChoice(session.dev("placement.platform"), platform,
                listOf("" to session.dev("placement.anyPlatform")) +
                    listOf("macos", "windows", "linux").map { it to session.devWord("platform", it) },
                editable && machine.isEmpty()) { save(it, machine) }
            DevChoice(session.dev("placement.machine"), machine,
                listOf("" to session.dev("placement.agentChooses")) +
                    choices.map { it.text("machineId") to it.text("label") }, editable) { save(platform, it) }
            if (!data.optBoolean("canEdit")) NessieNotice(session.dev("placement.readOnly"))
            if (choices.isEmpty()) NessieText(session.dev("placement.noMachines"))
            choices.forEach { row ->
                NessieListRow(row.text("label"), subtitle = devDetails(
                    session.devWord("machineKind", row.text("kind")), session.devWord("platform", row.text("os")),
                    devInUse(session, row.obj("sessions")), devAvailability(session, row, "placement.free"),
                ), meta = session.dev(if (row.optBoolean("eligible")) "placement.yes" else "placement.no"),
                    isSelected = machine == row.text("machineId"))
            }
        }
    }
}

internal fun devInUse(session: PageSession, data: JSONObject) = session.dev(
    "machines.inUse", "running" to data.optInt("running"), "limit" to data.optInt("limit"),
)

internal fun devAvailability(session: PageSession, data: JSONObject, open: String): String {
    if (data.optBoolean("available") || data.optBoolean("eligible")) return session.dev(open)
    val reason = data.text("reason")
    val until = session.copy.date(data.text("until"))
    return devDetails(session.devWord("admission", reason).ifBlank { session.dev("placement.notFree") },
        if (until.isEmpty()) "" else session.dev("placement.until", "time" to until))
}
