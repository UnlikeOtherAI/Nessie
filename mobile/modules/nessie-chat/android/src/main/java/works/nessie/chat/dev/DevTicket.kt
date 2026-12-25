package works.nessie.chat

import android.icu.text.CompactDecimalFormat
import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun DevTicket(session: PageSession, id: String) {
    val actions = rememberActions()
    val read = devRead(session, "$DEV_API/work/${segment(id)}", actions) { 10_000L }
    val key = read.value?.text("key").orEmpty()
    DevScreen(session, key.takeIf { it.isNotBlank() && it != id } ?: session.dev("ticket.title"), actions) {
        DevReadResult(session, read, actions, "ticket.loadError") { ticket ->
            NessieCard {
                NessieCardHeader(ticket.text("title"), status = session.devWord("workStage", ticket.text("stage")))
                CardText(devDetails(ticket.obj("project").text("name"), ticket.obj("board").text("name")))
                CardText(session.devWord("stageReason", ticket.text("stageReason")))
                val agent = ticket.obj("agent").text("name")
                if (agent.isNotEmpty()) NessieText(session.dev("ticket.workedBy", "name" to agent))
                val pr = ticket.obj("pullRequest")
                if (pr.text("url").startsWith("https://")) {
                    val prStatus = if (pr.text("state") == "open") {
                        session.devWord("pull.checks", pr.text("checks")).ifBlank { session.dev("pull.open") }
                    } else session.devWord("pull", pr.text("state"))
                    CardLink(session, devDetails(session.dev("ticket.pullRequest", "number" to pr.optInt("number")), prStatus),
                        pr.text("url"))
                }
                CardLink(session, session.dev("ticket.openTicket"), ticket.text("ticketPath"))
                CardLink(session, session.dev("ticket.openConversation"), ticket.text("threadPath"))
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
                }
            }
            ticket.optJSONObject("usage")?.let { DevTicketUsage(session, it) }
            DevPlacement(session, id)
            NessieCard {
                NessieCardHeader(session.dev("ticket.events.title"))
                val events = ticket.rows("events")
                if (events.isEmpty()) NessieText(session.dev("ticket.events.none"))
                events.forEach { event ->
                    NessieListRow(devDetails(session.devWord("ticket.events.kind", event.text("kind")),
                        event.text("detail")), subtitle = session.copy.date(event.text("at")))
                }
            }
        }
    }
}

/** What the ticket's T3 Code sessions used, by role, model and effort. A count nobody reported says so. */
@Composable
private fun DevTicketUsage(session: PageSession, usage: JSONObject) {
    fun amount(row: JSONObject, name: String): String {
        if (row.isNull(name)) return session.dev("ticket.usage.notReported")
        val compact = CompactDecimalFormat.getInstance(session.copy.locale, CompactDecimalFormat.CompactStyle.SHORT)
            .apply { maximumFractionDigits = 1 }.format(row.optLong(name))
        return if (row.optInt("incompleteRuns") > 0) session.dev("ticket.usage.atLeast", "amount" to compact) else compact
    }
    fun count(row: JSONObject, name: String, key: String) = row.optInt(name).takeIf { it > 0 }
        ?.let { session.dev("ticket.usage.$key", "amount" to it) }.orEmpty()
    NessieCard {
        NessieCardHeader(session.dev("ticket.usage.title"))
        NessieText(session.dev("ticket.usage.description"))
        val rows = usage.rows("rows")
        if (rows.isEmpty()) NessieText(session.dev("ticket.usage.none"))
        rows.forEach { row ->
            val names = row.optJSONArray("models")
            val models = (0 until (names?.length() ?: 0)).joinToString(", ") { names!!.optString(it) }
            NessieListRow(
                devDetails(models.ifBlank { session.dev("ticket.usage.unknownModel") }, row.text("effort")),
                subtitle = devDetails(session.devWord("sessionRole", row.text("role")), count(row, "runs", "runs"),
                    count(row, "failedRuns", "failed"), count(row, "restarts", "restarts")) + "\n" +
                    devDetails(session.dev("ticket.usage.line.input", "amount" to amount(row, "inputTokens")),
                        session.dev("ticket.usage.line.cached", "amount" to amount(row, "cacheReadTokens")),
                        session.dev("ticket.usage.line.output", "amount" to amount(row, "outputTokens"))),
                titleLines = 3, subtitleLines = 6)
        }
        val missing = usage.optInt("missingRuns")
        if (missing > 0) NessieText(session.dev("ticket.usage.missing", "amount" to missing))
    }
}

internal fun PageSession.devSessionStatus(item: JSONObject): String =
    devWord("sessionWaiting", item.obj("waiting").text("kind"))
        .ifBlank { devWord("sessionState", item.text("state")) }

@Composable
internal fun DevSessionRow(session: PageSession, item: JSONObject, target: String) {
    NessieListRow(item.text("title"), subtitle = devDetails(
        session.devWord("sessionRole", item.text("role")), session.devWord("sessionSource", item.text("source")),
        item.obj("machine").text("label"), item.text("model"),
    ), meta = session.devSessionStatus(item),
        accessory = if (target.isBlank()) null else NessieRowAccessory.Chevron,
        onClick = if (target.isBlank()) null else ({ session.open(target) }))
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
