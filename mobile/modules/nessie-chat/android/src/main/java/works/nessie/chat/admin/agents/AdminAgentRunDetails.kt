package works.nessie.chat

import android.icu.text.MeasureFormat
import android.icu.text.NumberFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The tools one run used, what started it and, for Nessie's own operators, where its time went. */
@Composable
internal fun AdminAgentRunDetails(session: AdminSession, agentId: String, runId: String) {
    AdminAgentLoad(
        session, AdminAgentPath.agent(agentId, "/runs/" + segment(runId) + "/tools"),
        failure = session.adminText("specialistTeams.runUnavailable"),
    ) { answer -> AdminAgentStack { AdminAgentToolLog(session, answer.rows("data")) } }
    AdminAgentLoad(session, "/api/v1/agents/runs/" + segment(runId) + "/started-by", quiet = true) { answer ->
        val sources = answer.rows("data")
        if (sources.isNotEmpty()) {
            NessieSection(title = session.adminText("channels.child.thoughtProcess.startedBy")) {
                sources.forEachIndexed { index, source ->
                    key(index) {
                        NessieListRow(
                            sourceName(session, source), leading = NessieRowLeading.Icon(NessieIconName.Zap),
                            accessory = NessieRowAccessory.Chevron,
                            onClick = {
                                session.follow(
                                    source.obj("managedSource").text("href").ifEmpty {
                                        "/admin/automations/triggers/" + segment(source.text("triggerId"))
                                    },
                                )
                            },
                        )
                    }
                }
            }
        }
    }
    if (session.viewer.superAdmin) RunTiming(session, runId)
}

private fun sourceName(session: AdminSession, source: JSONObject): String =
    when (source.obj("managedSource").text("kind")) {
        "crmWatch" -> session.adminText("commsCrm.watch.open")
        "ownerSms" -> session.adminText("sms.numberMyPersonal")
        "guestBooking" -> session.adminText("triggers.managedSource.guestBooking")
        "agentEmail" -> session.adminText("agents.email.openMailbox")
        else -> if (source.optBoolean("privateManualStart")) {
            session.adminText("triggers.detail.privateManualStart")
        } else {
            source.text("name").ifEmpty { session.adminText("channels.child.thoughtProcess.trigger") }
        }
    }

private class AdminAgentRunStage(val label: String, val took: Int, val details: List<String> = emptyList())

/** Where a run's time went, stage by stage. */
@Composable
private fun RunTiming(session: AdminSession, runId: String) {
    NessieSectionHeader(session.adminText("operations.runTiming.title"))
    AdminAgentLoad(
        session,
        AdminAgentPath.query("/api/v1/billing-platform/ledger/runs/timing", "runId" to runId, "limit" to "1"),
        failure = session.adminText("operations.runTiming.loadFailed"),
    ) { answer ->
        val stages = answer.obj("data").rows("runs").firstOrNull()?.optJSONObject("stages")
        if (stages == null) {
            AdminAgentNote(session.adminText("operations.runTiming.unavailable"))
        } else {
            val total = duration(session, stages.agentWhole("deliveredMs"))
            AdminAgentStack {
                AdminAgentLine(session.adminText("operations.runTiming.total", "total" to total))
                NessieSection {
                    stageLines(session, stages).forEachIndexed { index, stage ->
                        key(index) {
                            NessieListRow(
                                stage.label, subtitle = stage.details.joinToString("\n").ifEmpty { null },
                                meta = duration(session, stage.took),
                                leading = NessieRowLeading.Icon(NessieIconName.Clock), titleLines = 3,
                                subtitleLines = 16,
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun duration(session: AdminSession, milliseconds: Int): String {
    val taken = milliseconds.coerceAtLeast(0)
    val numbers = NumberFormat.getInstance(session.page.copy.locale)
    numbers.maximumFractionDigits = if (taken < 1000) 0 else 1
    val measure = when {
        taken < 1000 -> Measure(taken, MeasureUnit.MILLISECOND)
        taken < 60_000 -> Measure(taken / 1000.0, MeasureUnit.SECOND)
        else -> Measure(taken / 60_000.0, MeasureUnit.MINUTE)
    }
    return MeasureFormat.getInstance(session.page.copy.locale, MeasureFormat.FormatWidth.SHORT, numbers)
        .format(measure)
}

/** A moment that may not have been recorded. */
private fun JSONObject.moment(name: String): Int? = (opt(name) as? Number)?.toInt()

private fun stageLines(session: AdminSession, stages: JSONObject): List<AdminAgentRunStage> {
    fun stage(label: String, from: Int, to: Int) = AdminAgentRunStage(label, (to - from).coerceAtLeast(0))
    val claimed = stages.agentWhole("runClaimedMs")
    val decided = stages.moment("decideClaimedMs")
    val created = stages.moment("runCreatedMs") ?: stages.moment("decidedMs")
    val ready = stages.moment("setupDoneMs")
    val attempts = stages.rows("attempts")
    val lines = mutableListOf<AdminAgentRunStage>()
    if (decided != null) {
        lines += stage(session.adminText("operations.runTiming.stage.pickedUp"), 0, decided)
        lines += stage(session.adminText("operations.runTiming.stage.deciding"), decided, created ?: decided)
    }
    lines += stage(session.adminText("operations.runTiming.stage.queued"), created ?: 0, claimed)
    if (ready != null) lines += stage(session.adminText("operations.runTiming.stage.setup"), claimed, ready)
    for (attempt in attempts) lines += modelCall(session, attempt)
    if (stages.optBoolean("deliveryUnmeasured")) return lines
    val last = maxOf(claimed, ready ?: claimed, attempts.maxOfOrNull { it.agentWhole("resultMs") } ?: claimed)
    lines += stage(
        session.adminText("operations.runTiming.stage.delivering"), last, stages.agentWhole("deliveredMs"),
    )
    return lines
}

/** One question to a model, with what it waited for and how much it was given to read. */
private fun modelCall(session: AdminSession, attempt: JSONObject): AdminAgentRunStage {
    val sent = attempt.agentWhole("dispatchedMs")
    val accepted = attempt.moment("acceptedMs")
    val details = mutableListOf(
        session.adminText("operations.runTiming.startedAt", "at" to duration(session, sent)),
    )
    (attempt.moment("leasedMs") ?: accepted)?.let { taken ->
        details += session.adminText(
            "operations.runTiming.computerTook", "wait" to duration(session, taken - sent),
        )
    }
    attempt.moment("firstFrameMs")?.let { first ->
        details += session.adminText(
            "operations.runTiming.firstOutput", "wait" to duration(session, first - (accepted ?: sent)),
        )
    }
    attempt.moment("generationMs")?.let { worked ->
        details += session.adminText("operations.runTiming.modelTime", "time" to duration(session, worked))
    }
    val tokens = attempt.obj("promptTokensByAdapter")
    val all = tokens.keys().asSequence().sumOf { tokens.agentWhole(it) }
    if (all > 0) {
        details += session.adminText("operations.runTiming.promptTokens", "tokens" to session.agentWords.number(all))
    }
    attempt.moment("memoryBudgetTokens")?.let { details += remembered(session, tokens, it) }
    return AdminAgentRunStage(
        callName(session, attempt), (attempt.agentWhole("resultMs") - sent).coerceAtLeast(0), details,
    )
}

private fun callName(session: AdminSession, attempt: JSONObject): String {
    val lane = "lane" to when (attempt.text("lane")) {
        "local" -> session.adminText("operations.runTiming.lane.local")
        "subscription" -> session.adminText("operations.runTiming.lane.subscription")
        else -> session.adminText("operations.runTiming.lane.cloud")
    }
    return when (attempt.text("purpose")) {
        "main" -> session.adminText("operations.runTiming.call.main", lane)
        "utility" -> session.adminText("operations.runTiming.call.utility", lane)
        "reviewer" -> session.adminText("operations.runTiming.call.reviewer", lane)
        "follow_up_review" -> session.adminText("operations.runTiming.call.follow_up_review", lane)
        "worker" -> session.adminText("operations.runTiming.call.worker", lane)
        else -> session.adminText("operations.runTiming.call.unfinished", lane)
    }
}

/** What the run was reminded of, against how much room that has. */
private fun remembered(session: AdminSession, tokens: JSONObject, budget: Int): List<String> {
    val words = session.agentWords
    fun share(name: String) = "tokens" to words.number(tokens.agentWhole(name))
    val total = listOf("memory_cards", "memory_procedures", "memory_thoughts", "memory_learned")
        .sumOf { tokens.agentWhole(it) }
    return listOf(
        session.adminText(
            "operations.runTiming.memory.total", "tokens" to words.number(total), "budget" to words.number(budget),
        ),
        session.adminText("operations.runTiming.memory.section.memory_cards", share("memory_cards")),
        session.adminText("operations.runTiming.memory.section.memory_procedures", share("memory_procedures")),
        session.adminText("operations.runTiming.memory.section.memory_thoughts", share("memory_thoughts")),
        session.adminText("operations.runTiming.memory.section.memory_learned", share("memory_learned")),
        session.adminText("operations.runTiming.memory.section.todo_facts", share("todo_facts")),
        session.adminText("operations.runTiming.memory.section.admitted_checkpoint", share("admitted_checkpoint")),
    )
}
