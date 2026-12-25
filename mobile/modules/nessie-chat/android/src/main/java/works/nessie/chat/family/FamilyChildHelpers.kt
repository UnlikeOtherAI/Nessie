package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Date
import java.util.TimeZone
import works.nessie.ui.*

private fun PageSession.familyRuleWord(key: String, vararg values: Pair<String, Any?>) =
    famHome("shell.memberRules.$key", *values)

private val familyHourDays = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")
private val familyCalendarDays = listOf(
    Calendar.MONDAY, Calendar.TUESDAY, Calendar.WEDNESDAY, Calendar.THURSDAY, Calendar.FRIDAY,
    Calendar.SATURDAY, Calendar.SUNDAY,
)

/** The helpers and hours tab: which helpers a child may use, and when they answer. */
@Composable
internal fun FamilyChildHelpers(session: PageSession, child: FamilyMember) {
    FamilyAllowedHelpers(session, child)
    FamilyHelperHours(session, child)
}

private class FamilyAllowed(val chosen: List<String>, val shown: Boolean, val choices: List<JSONObject>)

@Composable
private fun FamilyAllowedHelpers(session: PageSession, child: FamilyMember) {
    val actions = rememberActions()
    val path = "${familyPersonPath(child.userId)}/allowed-agents"
    val read = familyUncachedRead("${session.route.owner}:$path", actions.version) {
        val allowed = session.projObj(path)
        // The child's own assistant is always theirs, so it is never listed.
        // The list stands on its own: a refused helper list leaves nothing to tick.
        val choices = familyOptional { session.familyRuleAgents() }.orEmpty()
            .filter { it.text("agentKind") != "personal_assistant" }
        FamilyAllowed(
            allowed.strings("agentIds"),
            allowed.optBoolean("supervised") && allowed.text("refusal").isEmpty(), choices,
        )
    }
    val value = read.value
    if (value == null) {
        if (read.failed) {
            NessieErrorState(session.famHouse("parents.error"), onRetry = { actions.refresh() })
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        }
        return
    }
    if (!value.shown) return
    // What was just pressed, shown until the server's answer replaces it.
    var pressed by remember(value) { mutableStateOf<List<String>?>(null) }
    val chosen = pressed ?: value.chosen
    NessiePageMargin {
        NessieNotice(
            session.familyRuleWord("allowed.description", "name" to child.name),
            title = session.familyRuleWord("allowed.title"),
        )
    }
    actions.error?.let { FamilyRefusalLine(it) }
    val summary = if (chosen.isEmpty()) session.familyRuleWord("allowed.all")
    else session.famHomeCount("shell.memberRules.allowed.some", chosen.size)
    NessieSection(footer = summary) {
        if (value.choices.isEmpty()) NessieListRow(session.familyRuleWord("allowed.empty"))
        value.choices.forEach { agent ->
            key(agent.id) {
                NessieChoiceRow(
                    agent.text("name"), isSelected = agent.id in chosen, kind = NessieChoiceKind.Multiple,
                    onClick = {
                        if (actions.busy == null) {
                            // Each tick saves as it is made; a refused one is put back.
                            val next = if (agent.id in chosen) chosen - agent.id else chosen + agent.id
                            pressed = next
                            val failure = session.familyRuleWord("allowed.saveFailed")
                            actions.submitRecovering("family-allowed", {
                                pressed = null
                                session.familyRefusalText(it, failure)
                            }) {
                                session.exchange(path, "PUT", JSONObject().put("agentIds", JSONArray(next)))
                                actions.refresh()
                            }
                        }
                    },
                )
            }
        }
    }
}

private data class FamilyHours(val days: List<String>, val start: String, val end: String, val zone: String) {
    fun json(): JSONObject =
        JSONObject().put("days", JSONArray(days)).put("start", start).put("end", end).put("timeZone", zone)

    companion object {
        fun of(value: JSONObject) = FamilyHours(
            value.strings("days"), value.text("start"), value.text("end"), value.text("timeZone"),
        )

        /** Every day 07:00 to 20:00 where the parent is, the web's starting set. */
        fun standard() = FamilyHours(familyHourDays, "07:00", "20:00", TimeZone.getDefault().id)
    }
}

/** [hours] is null when helpers answer at any time. */
private data class FamilyHoursRead(val hours: FamilyHours?, val refusal: String)

/** A wall-clock time as the picker holds it, and back. */
private fun familyClock(value: String): Date {
    val parts = value.split(':').mapNotNull(String::toIntOrNull)
    return Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, parts.getOrElse(0) { 0 })
        set(Calendar.MINUTE, parts.getOrElse(1) { 0 })
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }.time
}

private fun familyClockText(value: Date): String = Calendar.getInstance().apply { time = value }.let {
    "%02d:%02d".format(java.util.Locale.ROOT, it.get(Calendar.HOUR_OF_DAY), it.get(Calendar.MINUTE))
}

/** The region zones the server knows (not Java's `SystemV/…` and three-letter names), with the chosen one. */
private fun familyZones(chosen: String): List<String> {
    val regions = TimeZone.getAvailableIDs().filter { '/' in it && !it.startsWith("SystemV/") }.sorted()
    return if (chosen in regions) regions else listOf(chosen) + regions
}

private fun PageSession.familyDayName(index: Int): String {
    val names = java.text.DateFormatSymbols.getInstance(copy.locale).weekdays
    return names.getOrNull(familyCalendarDays[index]).orEmpty().ifEmpty { familyHourDays[index] }
}

@Composable
private fun FamilyHelperHours(session: PageSession, child: FamilyMember) {
    val actions = rememberActions()
    val path = "${familyPersonPath(child.userId)}/agent-hours"
    val read = familyUncachedRead("${session.route.owner}:$path", actions.version) {
        val answer = session.projObj(path)
        FamilyHoursRead(answer.optJSONObject("hours")?.let(FamilyHours::of), answer.text("refusal"))
    }
    val value = read.value
    if (value == null) {
        if (read.failed) {
            NessieErrorState(session.familyRuleWord("hours.loadFailed"), onRetry = { actions.refresh() })
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        }
        return
    }
    var pressed by remember(value) { mutableStateOf<FamilyHoursRead?>(null) }
    var picking by remember { mutableStateOf(false) }
    val hours = (pressed ?: value).hours
    val failure = session.familyRuleWord("hours.saveFailed")

    fun save(next: FamilyHours?) {
        if (actions.busy != null) return
        pressed = FamilyHoursRead(next, value.refusal)
        actions.submitRecovering("family-hours", {
            pressed = null
            session.familyRefusalText(it, failure)
        }) {
            session.exchange(path, "PUT", JSONObject().put("hours", next?.json() ?: JSONObject.NULL))
            actions.refresh()
        }
    }

    /** Equal times are no window at all: they stay on screen, unsaved, until the other changes too. */
    fun time(next: FamilyHours) {
        if (next == hours) return
        if (next.start == next.end) pressed = FamilyHoursRead(next, value.refusal) else save(next)
    }

    actions.error?.let { FamilyRefusalLine(it) }
    val about = session.familyRuleWord("hours.description", "name" to child.name)
    // A refused switch stays, locked, with what it is for and why it cannot be changed.
    val refused = value.refusal.takeIf { it.isNotEmpty() }
        ?.let { "$about\n" + session.familyRuleWord("refusal.$it", "name" to child.name) }
    NessieSection(title = session.familyRuleWord("hours.title")) {
        NessieSwitchRow(
            session.familyRuleWord("hours.switch"), hours != null,
            { on -> save(if (on) FamilyHours.standard() else null) },
            detail = about,
            isBusy = actions.busy != null, lockedReason = refused,
        )
    }
    if (refused != null || hours == null) return
    NessieSection(title = session.familyRuleWord("hours.days")) {
        familyHourDays.forEachIndexed { index, day ->
            key(day) {
                NessieChoiceRow(
                    session.familyDayName(index), isSelected = day in hours.days, kind = NessieChoiceKind.Multiple,
                    onClick = {
                        val next = familyHourDays.filter { (it == day) != (it in hours.days) }
                        // At least one day stays chosen.
                        if (next.isNotEmpty()) save(hours.copy(days = next))
                    },
                )
            }
        }
    }
    NessiePageMargin {
        NessieFormField(session.familyRuleWord("hours.from")) {
            NessieDateField(
                session.familyRuleWord("hours.from"), familyClock(hours.start),
                { time(hours.copy(start = familyClockText(it))) },
                mode = NessieDateMode.Time, locale = session.copy.locale,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(
            session.familyRuleWord("hours.to"),
            help = if (hours.end < hours.start) session.familyRuleWord("hours.overnight") else null,
        ) {
            NessieDateField(
                session.familyRuleWord("hours.to"), familyClock(hours.end),
                { time(hours.copy(end = familyClockText(it))) },
                mode = NessieDateMode.Time, locale = session.copy.locale,
            )
        }
    }
    NessieSection {
        NessieListRow(
            session.familyRuleWord("hours.timeZone"), subtitle = hours.zone.replace('_', ' '),
            accessory = NessieRowAccessory.Chevron, onClick = { picking = true },
        )
    }
    NessieSelectSheet(
        title = session.familyRuleWord("hours.timeZone"), isPresented = picking, onClose = { picking = false },
        options = remember(hours.zone) { familyZones(hours.zone).map { NessieOption(it, it.replace('_', ' ')) } },
        emptyTitle = session.familyRuleWord("hours.timeZone"), value = hours.zone,
        onChange = { zone -> if (zone != hours.zone) save(hours.copy(zone = zone)) },
    )
}
