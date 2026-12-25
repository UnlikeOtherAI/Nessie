package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * What an agent's work on the ticket is doing, for everyone who reads the ticket
 * (docs/standards/ticket-work.md → "What the project sees"): which agent works it, where the work
 * stands and why, the reminder it set, and the way into its work thread. It names no machine.
 */
@Composable
internal fun TicketWorkSection(store: TicketStore) {
    val session = store.session
    val scope = rememberCoroutineScope()
    var historyOpen by remember { mutableStateOf(false) }
    val work = store.work ?: JSONObject()
    val records = work.rows("records")
    val startable = work.rows("startableAssignmentTriggers")
    val inactive = work.rows("inactiveAssignmentTriggers")
    val delegated = work.rows("delegated")
    val history = work.rows("history")
    val lastSkip = work.optJSONObject("lastSkip")
    val noTrigger = work.optBoolean("noAssignmentTrigger")
    // Live work that runs without an explicit goal is read every ten seconds, as on the web.
    val polling = records.none { it.optBoolean("goalEnabled") } &&
        records.any { TicketWorkWords.isLive(it.text("status")) }
    LaunchedEffect(polling) {
        while (polling && session.active()) {
            delay(10_000)
            store.readWork()
        }
    }
    if (store.work == null) {
        if ("work" in store.failures) {
            TicketFailure(session.ticket("triggers.ticket.workUi.ariaLabel")) { scope.launch { store.readWork() } }
        }
        return
    }
    // Nothing to learn: no record, no skip, no history, no rule and nothing to start.
    val nothing = records.isEmpty() && delegated.isEmpty() && lastSkip == null && history.isEmpty() &&
        inactive.isEmpty() && startable.isEmpty() && !noTrigger
    if (nothing) return
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        startable.forEach { trigger -> key(trigger.id) { TicketWorkStart(store, trigger) } }
        delegated.forEach { record -> DelegatedWork(session, record) }
        records.forEach { record -> key(record.id) { TicketWorkChip(store, record, lastSkip) } }
        if (records.isNotEmpty()) TicketWriters(store, records.map { it.id })
        if (noTrigger) {
            NessiePageMargin { WorkNote(session.ticket("triggers.detail.noAssignmentTrigger")) }
        }
        inactive.forEach { rule ->
            NessiePageMargin {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                ) {
                    NessieIcon(NessieIconName.Close, size = NessieIconSize.Sm, color = NessieColorRole.DangerText)
                    NessieText(
                        rule.text("name") + " · " + TicketWorkWords.inactiveRuleLabel(session, rule),
                        role = NessieTextRole.Footnote,
                    )
                }
            }
        }
        // A refused move back is said on the parked work's own row, not twice.
        if (lastSkip != null && records.none { TicketWorkWords.refusedReentry(it, lastSkip) != null }) {
            SkipNotice(store, lastSkip)
        }
        if (history.isNotEmpty()) {
            val count = history.size.toString()
            NessieDisclosure(
                session.ticket("triggers.ticket.workUi.workHistory", "count" to count), historyOpen,
                { historyOpen = it },
            ) {
                history.forEach { WorkNote(TicketWorkWords.historyLine(session, it)) }
            }
        }
    }
}

/** A quiet line of explanation. */
@Composable
internal fun WorkNote(text: String) {
    NessieText(text, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
}

/** Somebody's own assistant: attributed to its owner, as every ticket surface does. */
@Composable
private fun DelegatedWork(session: PageSession, record: JSONObject) {
    val name = TicketWorkWords.delegatedName(session, record.obj("owner"))
    NessieCard {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        ) {
            NessieAvatar(name, size = NessieAvatarSize.Sm)
            NessieText(name + " · " + TicketWorkWords.status(session, record.text("status")))
        }
    }
}

/** A move that started or resumed nothing is said here until work starts after it. */
@Composable
private fun SkipNotice(store: TicketStore, skip: JSONObject) {
    val session = store.session
    val agent = skip.text("agentName")
    val assignee = skip.text("assignmentAgentId")
    NessieCard {
        val why = TicketWorkWords.skipSentence(session, skip.text("reason"), skip.optBoolean("reentry"))
        NessieText("$agent: $why", role = NessieTextRole.Footnote)
        if (store.editable && assignee.isNotEmpty()) {
            NessieButton(
                session.ticket("triggers.ticket.workUi.assignAgent", "agent" to agent),
                onClick = {
                    store.change(session.ticket("taskDialog.unknownError")) {
                        store.assign(TicketAssignee.Agent(assignee))
                    }
                },
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
            )
        }
    }
}

/** One record of an agent working the ticket: the chip under the ticket's fields. */
@Composable
private fun TicketWorkChip(store: TicketStore, record: JSONObject, lastSkip: JSONObject?) {
    val session = store.session
    val canEditBoard = store.work?.optBoolean("viewerCanEditBoard") == true
    val status = record.text("status")
    val agent = record.obj("agent").text("name")
    NessieCard {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            NessieAvatar(agent, icon = NessieIconName.Bot, size = NessieAvatarSize.Sm, shape = NessieAvatarShape.Tile)
            NessieDot(tone = TicketWorkWords.tone(status))
            NessieText(TicketWorkWords.headline(session, record), role = NessieTextRole.BodyStrong)
        }
        val startedBy = record.text("startedByName")
        if (startedBy.isNotEmpty()) {
            WorkNote(session.ticket("triggers.ticket.workUi.startedBy", "name" to startedBy))
        }
        TicketWorkWords.wakeLine(session, record)?.let { WorkNote(it) }
        TicketWorkWords.machineRefusal(session, record)?.let { WorkNote(it) }
        TicketWorkGoal(store, record, canEditBoard)
        record.optJSONObject("pendingReminder")?.let { reminder ->
            WorkNote(TicketWorkWords.reminderLine(session, reminder))
            if (canEditBoard) {
                NessieButton(
                    session.ticket("triggers.ticket.workUi.cancel"),
                    onClick = { store.cancelReminder(reminder.id) },
                    variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                    isLoading = store.writing, enabled = !store.writing,
                )
            }
        }
        TicketWorkWords.questionLine(session, record)?.let { WorkNote(it) }
        TicketWorkWords.stateLine(session, record, lastSkip)?.let {
            NessieText(
                it, role = NessieTextRole.Footnote,
                color = if (status == "failed") NessieColorRole.DangerText else NessieColorRole.InkMuted,
            )
        }
        val thread = record.optJSONObject("thread")
        val route = store.onOpenRoute
        if (thread != null && route != null) {
            NessieLink(
                session.ticket("triggers.ticket.workUi.openThread"),
                onClick = {
                    route("/channels/${segment(thread.text("channelId"))}/threads/${segment(thread.id)}")
                },
            )
        }
    }
}

/** The goal a record of work runs by, for whoever may steer it. */
@Composable
private fun TicketWorkGoal(store: TicketStore, record: JSONObject, canEdit: Boolean) {
    val session = store.session
    val enabled = record.optBoolean("goalEnabled")
    var goal by remember(record.id) { mutableStateOf<JSONObject?>(null) }
    var failed by remember(record.id) { mutableStateOf(false) }
    LaunchedEffect(record.id, enabled) {
        if (!enabled || goal != null) return@LaunchedEffect
        failed = false
        try {
            goal = store.readGoal(record.id)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieProjects", "The work's goal was not read", error)
            failed = session.active()
        }
    }
    val held = goal
    when {
        !enabled -> if (canEdit) {
            NessieButton(
                session.ticket("specialistTeams.goal.runTicket"),
                onClick = { store.activateGoal(record.id) { goal = it } },
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                isLoading = store.writing, enabled = !store.writing,
            )
        }
        held != null -> TicketGoalControls(session, held, canEdit) { action ->
            store.controlGoal(record.id, held.optInt("revision"), action) { goal = it }
        }
        failed -> NessieText(
            session.ticket("specialistTeams.goal.failed"), role = NessieTextRole.Footnote,
            color = NessieColorRole.DangerText,
        )
        else -> NessieSpinner()
    }
}

/** A goal on a ticket's work: what it is after, how it stands, and the ways to steer it. */
@Composable
private fun TicketGoalControls(session: PageSession, goal: JSONObject, canEdit: Boolean, press: (String) -> Unit) {
    val criteria = goal.rows("criteria")
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        if (goal.text("objective").isNotEmpty()) NessieText(goal.text("objective"))
        NessieText(
            session.ticket("specialistTeams.goal.state.${goal.text("state")}"), role = NessieTextRole.LabelStrong,
        )
        if (goal.text("blocker").isNotEmpty()) WorkNote(goal.text("blocker"))
        criteria.forEach { NessieText("• " + it.text("requirement"), role = NessieTextRole.Footnote) }
        if (canEdit) {
            NessieButtonRow {
                listOf("canPause" to "pause", "canResume" to "resume", "canStop" to "stop").forEach { (flag, action) ->
                    if (goal.optBoolean(flag)) {
                        NessieButton(
                            session.ticket("specialistTeams.goal.$action"), onClick = { press(action) },
                            size = NessieButtonSize.Compact,
                        )
                    }
                }
            }
            if (goal.optBoolean("canStop") && criteria.isNotEmpty()) {
                WorkNote(session.ticket("specialistTeams.goal.amendHint"))
            }
        }
    }
}

/**
 * Starting a ticket with an agent: first the exact preview of what a start would do, then its
 * confirmation. What a person approved cannot be replaced by an edit made in between.
 */
@Composable
private fun TicketWorkStart(store: TicketStore, trigger: JSONObject) {
    val session = store.session
    var offer by remember { mutableStateOf<JSONObject?>(null) }
    var queued by remember { mutableStateOf(false) }
    val held = offer
    NessieCard {
        when {
            queued -> NessieText(session.ticket("triggers.detail.ticketStartQueued"))
            held != null -> {
                val preview = held.obj("preview")
                NessieText(
                    session.ticket("triggers.ticket.confirmStart", "agent" to preview.text("agent")),
                    role = NessieTextRole.BodyStrong,
                )
                StartPreview(preview)
                NessieButtonRow {
                    NessieButton(
                        session.proj("common.cancel"), onClick = { offer = null }, size = NessieButtonSize.Compact,
                    )
                    NessieButton(
                        session.ticket("triggers.ticket.startOne"),
                        onClick = {
                            store.startWork(
                                trigger.id, held.obj("confirmation"), { queued = true }, { offer = null },
                            )
                        },
                        variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
                        isLoading = store.writing, enabled = !store.writing,
                    )
                }
            }
            else -> {
                NessieText(trigger.text("name"))
                NessieButton(
                    session.ticket("triggers.detail.runNow"),
                    onClick = { store.reviewStart(trigger.id) { offer = it } },
                    size = NessieButtonSize.Compact, isLoading = store.writing, enabled = !store.writing,
                )
            }
        }
    }
}

/** What the agent would be told: the ticket and the evals it is judged by. */
@Composable
private fun StartPreview(preview: JSONObject) {
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        NessieText(preview.text("title"), role = NessieTextRole.BodyStrong)
        if (preview.text("purpose").isNotEmpty()) NessieText(preview.text("purpose"))
        if (preview.text("detail").isNotEmpty()) NessieText(preview.text("detail"))
        preview.rows("evals").forEach { eval ->
            NessieText(eval.text("title"), role = NessieTextRole.BodyStrong)
            if (eval.text("description").isNotEmpty()) WorkNote(eval.text("description"))
            eval.rows("links").forEach { link ->
                WorkNote(devDetails(link.text("label"), link.text("url")))
            }
        }
    }
}
